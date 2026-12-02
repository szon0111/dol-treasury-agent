// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "./Base.t.sol";
import {DolTreasury} from "../src/DolTreasury.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract VoteBySigTest is BaseTest {
    bytes32 internal id;
    address internal relayer = makeAddr("relayer");

    function setUp() public override {
        super.setUp();
        _fund();
        id = _id("inv-50");
        vm.prank(agent);
        t.requestPayment(id, vendor, 50 * USD, bytes32(0));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    bytes32 internal constant TYPEHASH =
        keccak256("Vote(bytes32 invoiceId,address payee,uint256 amount,bytes32 purposeHash,bool support)");

    /// Digest built off-chain for the given terms, the way a wallet would.
    function _termsDigest(bytes32 invoiceId, address payee, uint256 amount, bytes32 purposeHash, bool support)
        internal
        view
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(TYPEHASH, invoiceId, payee, amount, purposeHash, support));
        return keccak256(abi.encodePacked("\x19\x01", t.domainSeparator(), structHash));
    }

    function test_digestCommitsToStoredTerms() public view {
        assertEq(t.VOTE_TYPEHASH(), TYPEHASH);
        assertEq(t.voteDigest(id, true), _termsDigest(id, vendor, 50 * USD, bytes32(0), true));
    }

    function test_presignedVotesCannotApproveDifferentTerms() public {
        // Review finding: backers sign for "5 USD to vendor"; the agent then
        // requests the same ID for 95 USD to another payee.
        bytes32 id2 = _id("inv-presigned");
        bytes32 shown = _termsDigest(id2, vendor, 5 * USD, bytes32(0), true);
        bytes memory s50 = _sign(k50, shown);
        address thief = makeAddr("thief");
        vm.prank(agent);
        t.requestPayment(id2, thief, 95 * USD, bytes32(0));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id2, true, s50);
    }

    function test_signatureForOtherChainReverts() public {
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.chainId(177);
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
    }

    function test_validSignatureCountsForSigner() public {
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.expectEmit(true, true, false, true, address(t));
        emit DolTreasury.Voted(id, b30, true, 30 * USD);
        vm.prank(relayer);
        t.voteBySig(id, true, sig);
        assertTrue(t.hasVoted(id, b30));
        assertEq(t.getPayment(id).yes, 30 * USD);
    }

    function test_relayedVotesPassDemoProposal() public {
        vm.prank(relayer);
        t.voteBySig(id, true, _sign(k50, t.voteDigest(id, true)));
        vm.prank(relayer);
        t.voteBySig(id, true, _sign(k20, t.voteDigest(id, true)));
        assertEq(uint8(t.getPayment(id).state), uint8(DolTreasury.State.Approved));
    }

    function test_replayReverts() public {
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.prank(relayer);
        t.voteBySig(id, true, sig);
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.AlreadyVoted.selector);
        t.voteBySig(id, true, sig);
    }

    function test_flippedSupportDoesNotCountForBacker() public {
        // Signature for "yes" submitted as "no" recovers a different address.
        bytes memory sig = _sign(k30, t.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, false, sig);
    }

    function test_forgedByNonBackerReverts() public {
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        bytes memory sig = _sign(strangerKey, t.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
    }

    function test_malformedSignatureReverts() public {
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 3));
        t.voteBySig(id, true, hex"010203");
    }

    function test_signatureForOtherTreasuryReverts() public {
        // Same code, other address: the mainnet-copy case (gap B1).
        DolTreasury other =
            new DolTreasury(IERC20(address(usd)), founder, agent, BUDGET, WINDOW, FEE_BPS, NOTICE, false);
        bytes memory sig = _sign(k30, other.voteDigest(id, true));
        vm.prank(relayer);
        vm.expectRevert(DolTreasury.NotBacker.selector);
        t.voteBySig(id, true, sig);
    }
}
