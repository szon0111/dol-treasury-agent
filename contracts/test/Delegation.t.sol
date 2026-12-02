// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";

/// v0.3 piece 1: a backer names one delegate, who votes with the backer's
/// weight, directly or by a relayed signature that names the backer.
contract DelegationTest is BaseTest {
    bytes32 internal id;
    address internal del = makeAddr("delegate");
    uint256 internal delKey;
    address internal relayer = makeAddr("relayer");
    address internal stranger = makeAddr("stranger");

    bytes32 internal constant DELEGATE_TYPEHASH = keccak256(
        "DelegateVote(bytes32 invoiceId,address payee,uint256 amount,bytes32 purposeHash,bool support,address backer)"
    );

    function setUp() public override {
        super.setUp();
        (del, delKey) = makeAddrAndKey("delegate");
        _deposit3();
        vm.prank(b50);
        t.setDelegate(del);
        _closeAndWait();
        vm.prank(founder);
        t.start();
        id = _id("inv-50");
        vm.prank(agent);
        t.requestPayment(id, vendor, 50 * USD, bytes32(0));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_typehashAndDigest() public view {
        assertEq(t.DELEGATE_VOTE_TYPEHASH(), DELEGATE_TYPEHASH);
        bytes32 structHash = keccak256(abi.encode(DELEGATE_TYPEHASH, id, vendor, 50 * USD, bytes32(0), true, b50));
        assertEq(
            t.delegateVoteDigest(id, b50, true),
            keccak256(abi.encodePacked("\x19\x01", t.domainSeparator(), structHash))
        );
    }

    function test_setDelegate_onlyBacker() public {
        vm.prank(stranger);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.setDelegate(del);
    }

    function test_setDelegate_notSelf() public {
        vm.prank(b30);
        vm.expectRevert(DolTreasury.BadDelegate.selector);
        t.setDelegate(b30);
    }

    function test_setDelegate_emitsAndStores() public {
        vm.expectEmit(true, true, false, false, address(t));
        emit DolTreasury.DelegateSet(b30, del);
        vm.prank(b30);
        t.setDelegate(del);
        assertEq(t.delegateOf(b30), del);
    }

    function test_delegate_votesWithBackerWeight() public {
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Voted(id, b50, true, 50 * USD);
        vm.expectEmit(true, true, true, false, address(t));
        emit DolTreasury.DelegateVoted(id, b50, del);
        vm.prank(del);
        t.voteFor(id, b50, true);
        assertTrue(t.hasVoted(id, b50));
        assertFalse(t.hasVoted(id, del));
        assertEq(t.getPayment(id).yes, 50 * USD);
        vm.prank(b20);
        t.vote(id, true);
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
    }

    function test_voteFor_revertsForStranger() public {
        vm.prank(stranger);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteFor(id, b50, true);
        // A delegate of one backer is not a delegate of another.
        vm.prank(del);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteFor(id, b30, true);
    }

    function test_backerThenDelegate_revertsAlreadyVoted() public {
        vm.prank(b50);
        t.vote(id, true); // 50 alone does not pass, so the record stays Voting
        vm.prank(del);
        vm.expectRevert(DolTreasury.AlreadyVoted.selector);
        t.voteFor(id, b50, false);
    }

    function test_delegateThenBacker_revertsAlreadyVoted() public {
        vm.prank(del);
        t.voteFor(id, b50, true);
        vm.prank(b50);
        vm.expectRevert(DolTreasury.AlreadyVoted.selector);
        t.vote(id, false);
    }

    function test_revoke_blocksDelegate() public {
        vm.expectEmit(true, true, false, false, address(t));
        emit DolTreasury.DelegateSet(b50, address(0));
        vm.prank(b50);
        t.setDelegate(address(0));
        vm.prank(del);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteFor(id, b50, true);
        // The backer can still vote directly.
        vm.prank(b50);
        t.vote(id, true);
        assertEq(t.getPayment(id).yes, 50 * USD);
    }

    function test_revoke_doesNotUndoCastVote() public {
        vm.prank(del);
        t.voteFor(id, b50, true);
        vm.prank(b50);
        t.setDelegate(address(0));
        assertEq(t.getPayment(id).yes, 50 * USD);
        assertTrue(t.hasVoted(id, b50));
    }

    function test_voteBySigFor_valid() public {
        bytes memory sig = _sign(delKey, t.delegateVoteDigest(id, b50, true));
        vm.expectEmit(true, true, true, false, address(t));
        emit DolTreasury.DelegateVoted(id, b50, del);
        vm.prank(relayer);
        t.voteBySigFor(id, b50, true, sig);
        assertTrue(t.hasVoted(id, b50));
        assertEq(t.getPayment(id).yes, 50 * USD);
    }

    function test_voteBySigFor_wrongBacker_reverts() public {
        // del is also b30's delegate; a signature for b50 must not count for b30.
        vm.prank(b30);
        t.setDelegate(del);
        bytes memory sig = _sign(delKey, t.delegateVoteDigest(id, b50, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteBySigFor(id, b30, true, sig);
    }

    function test_voteBySigFor_flippedSupport_reverts() public {
        bytes memory sig = _sign(delKey, t.delegateVoteDigest(id, b50, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteBySigFor(id, b50, false, sig);
    }

    function test_delegateSig_notValidForVoteBySig() public {
        // b30 is b50's delegate and also a backer: its delegate signature must
        // not count as its own direct vote, nor as b50's.
        vm.prank(b50);
        t.setDelegate(b30);
        bytes memory sig = _sign(k30, t.delegateVoteDigest(id, b50, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
        // And a direct-vote signature is not a delegate signature.
        bytes memory direct = _sign(k30, t.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotDelegate.selector);
        t.voteBySigFor(id, b50, true, direct);
    }

    function test_delegateOfWithdrawnBacker_reverts() public {
        // Fresh treasury round: b20 names a delegate, then withdraws before start.
        setUpWithdrawn();
    }

    function setUpWithdrawn() internal {
        super.setUp(); // new treasury, fresh balances
        _deposit3();
        vm.prank(b20);
        t.setDelegate(del);
        vm.prank(founder);
        t.closeFunding();
        vm.prank(b20);
        t.withdraw();
        vm.warp(block.timestamp + NOTICE);
        vm.prank(founder);
        t.start();
        bytes32 x = _id("inv-x");
        vm.prank(agent);
        t.requestPayment(x, vendor, 50 * USD, bytes32(0));
        vm.prank(del);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteFor(x, b20, true);
    }
}
