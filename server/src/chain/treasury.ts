import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  erc20Abi,
  http,
  maxUint256,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  keccak256,
  toHex,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { treasuryAbi } from "./abi";
import { TxQueue } from "./txQueue";

export const STATES = ["None", "Voting", "Approved", "Rejected", "Released", "Paid"] as const;
export type PaymentState = (typeof STATES)[number];
export const PHASES = ["Funding", "Closing", "Operating", "WoundDown"] as const;
export type Phase = (typeof PHASES)[number];

export interface Payment {
  payee: Address;
  amount: bigint;
  purposeHash: Hex;
  state: PaymentState;
  deadline: bigint;
  yes: bigint;
  no: bigint;
  releasedAmount: bigint;
  txHash: Hex;
  payeeBalanceAtRelease: bigint;
}

/** Gap B1: a vote signs the stored terms of the payment. */
export const VOTE_TYPES = {
  Vote: [
    { name: "invoiceId", type: "bytes32" },
    { name: "payee", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "purposeHash", type: "bytes32" },
    { name: "support", type: "bool" },
  ],
} as const;

/** v0.3: a delegate signs the same terms plus the backer whose weight it uses. */
export const DELEGATE_VOTE_TYPES = {
  DelegateVote: [
    { name: "invoiceId", type: "bytes32" },
    { name: "payee", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "purposeHash", type: "bytes32" },
    { name: "support", type: "bool" },
    { name: "backer", type: "address" },
  ],
} as const;

/** `kindOf` values: 0 payment, 1 milestone, 2 wind-down. */
export const KINDS = ["payment", "milestone", "windDown"] as const;
export type RecordKind = (typeof KINDS)[number];

/** The purposeHash of every wind-down record. */
export const WIND_DOWN_HASH = keccak256(toHex("WIND_DOWN"));

/** A transaction that was mined and reverted. */
export class TxRevertedError extends Error {}

/** True when the chain clearly refused the call; false for RPC errors and timeouts. */
export function isRevert(e: unknown): boolean {
  if (e instanceof TxRevertedError) return true;
  return e instanceof BaseError && e.walk((x) => x instanceof ContractFunctionRevertedError) instanceof ContractFunctionRevertedError;
}

/** The custom error name of a revert, or undefined when the failure was not a revert. */
export function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined;
  const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
  return r instanceof ContractFunctionRevertedError ? r.data?.errorName : undefined;
}

export interface TreasuryOptions {
  rpcUrl: string;
  chainId: number;
  address: Address;
  agentKey: Hex;
  relayerKey: Hex;
}

export class Treasury {
  readonly pub: PublicClient;
  readonly agent: PrivateKeyAccount;
  readonly relayer: PrivateKeyAccount;
  readonly address: Address;
  readonly chainId: number;
  private readonly agentWallet: WalletClient;
  private readonly relayerWallet: WalletClient;
  private readonly agentQ = new TxQueue();
  private readonly relayerQ = new TxQueue();
  private tokenAddress?: Address;

  constructor(o: TreasuryOptions) {
    const chain = defineChain({
      id: o.chainId,
      name: `chain-${o.chainId}`,
      nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
      rpcUrls: { default: { http: [o.rpcUrl] } },
    });
    const transport = http(o.rpcUrl);
    this.address = o.address;
    this.chainId = o.chainId;
    // Receipts within about a second; Bun.serve keeps the request open meanwhile.
    this.pub = createPublicClient({ chain, transport, pollingInterval: 1_000 }) as PublicClient;
    this.agent = privateKeyToAccount(o.agentKey);
    this.relayer = privateKeyToAccount(o.relayerKey);
    this.agentWallet = createWalletClient({ chain, transport, account: this.agent });
    this.relayerWallet = createWalletClient({ chain, transport, account: this.relayer });
  }

  private read(functionName: string, args: readonly unknown[] = []): Promise<unknown> {
    return this.pub.readContract({ address: this.address, abi: treasuryAbi, functionName, args } as never);
  }

  async getPayment(id: Hex): Promise<Payment> {
    const p = (await this.read("getPayment", [id])) as Omit<Payment, "state"> & { state: number };
    return { ...p, state: STATES[p.state]! };
  }
  async budgetLeft() { return (await this.read("budgetLeft")) as bigint; }
  async monthlyBudget() { return (await this.read("monthlyBudget")) as bigint; }
  async spentThisPeriod() { return (await this.read("spentThisPeriod")) as bigint; }
  async totalContributed() { return (await this.read("totalContributed")) as bigint; }
  async closedAt() { return (await this.read("closedAt")) as bigint; }
  async noticePeriod() { return (await this.read("noticePeriod")) as bigint; }
  async releaseCap(id: Hex) { return (await this.read("releaseCap", [id])) as bigint; }
  async weightOf(a: Address) { return (await this.read("weightOf", [a])) as bigint; }
  async hasVoted(id: Hex, a: Address) { return (await this.read("hasVoted", [id, a])) as boolean; }
  async voteDigest(id: Hex, support: boolean) { return (await this.read("voteDigest", [id, support])) as Hex; }
  async phase(): Promise<Phase> { return PHASES[Number(await this.read("phase"))]!; }
  async founder() { return (await this.read("founder")) as Address; }
  /** The token allowance from `owner` to the treasury: a deposit needs at least the amount. */
  async allowanceOf(owner: Address): Promise<bigint> {
    return this.pub.readContract({ address: await this.token(), abi: erc20Abi, functionName: "allowance", args: [owner, this.address] });
  }
  async openRelease() { return (await this.read("openRelease")) as Hex; }
  /** The agent address fixed in the contract. */
  async contractAgent() { return (await this.read("agent")) as Address; }
  /** The agent wallet's standing allowance to the treasury (SPEC.md:100). */
  async agentAllowance(): Promise<bigint> {
    return this.pub.readContract({ address: await this.token(), abi: erc20Abi, functionName: "allowance", args: [this.agent.address, this.address] });
  }

  // v0.3
  async delegateOf(backer: Address) { return (await this.read("delegateOf", [backer])) as Address; }
  async delegateVoteDigest(id: Hex, backer: Address, support: boolean) {
    return (await this.read("delegateVoteDigest", [id, backer, support])) as Hex;
  }
  async kindOf(id: Hex): Promise<RecordKind> { return KINDS[Number(await this.read("kindOf", [id]))] ?? "payment"; }
  async governanceCount() { return (await this.read("governanceCount")) as bigint; }
  async governanceIds(i: bigint) { return (await this.read("governanceIds", [i])) as Hex; }
  async milestoneText(id: Hex) { return (await this.read("milestoneText", [id])) as string; }
  async spendable() { return (await this.read("spendable")) as bigint; }
  async returnsHeld() { return (await this.read("returnsHeld")) as bigint; }
  async milestoneBudget() { return (await this.read("milestoneBudget")) as bigint; }
  async claimableReturns(a: Address) { return (await this.read("claimableReturns", [a])) as bigint; }
  async exitable(a: Address) { return (await this.read("exitable", [a])) as bigint; }
  async exited(a: Address) { return (await this.read("exited", [a])) as bigint; }
  async windDownId() { return (await this.read("windDownId")) as Hex; }

  async token(): Promise<Address> {
    this.tokenAddress ??= (await this.read("token")) as Address;
    return this.tokenAddress;
  }
  async tokenDecimals(): Promise<number> {
    return this.pub.readContract({ address: await this.token(), abi: erc20Abi, functionName: "decimals" });
  }
  async tokenBalance(owner: Address): Promise<bigint> {
    return this.pub.readContract({ address: await this.token(), abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  }
  async blockTime(): Promise<bigint> {
    return (await this.pub.getBlock()).timestamp;
  }
  async latestBlock(): Promise<{ number: bigint; timestamp: bigint }> {
    const b = await this.pub.getBlock();
    return { number: b.number, timestamp: b.timestamp };
  }
  domain() {
    return { name: "DolTreasury", version: "1", chainId: this.chainId, verifyingContract: this.address } as const;
  }

  private send(signer: "agent" | "relayer", to: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<Hex> {
    const queue = signer === "agent" ? this.agentQ : this.relayerQ;
    const wallet = signer === "agent" ? this.agentWallet : this.relayerWallet;
    const account = signer === "agent" ? this.agent : this.relayer;
    return queue.run(async () => {
      const sim = (await this.pub.simulateContract({ address: to, abi, functionName, args, account } as never)) as { request: unknown };
      const hash = await wallet.writeContract(sim.request as never);
      const receipt = await this.pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new TxRevertedError(`${functionName} reverted in ${hash}`);
      return hash;
    });
  }

  requestPayment(id: Hex, payee: Address, amount: bigint, purposeHash: Hex) {
    return this.send("agent", this.address, treasuryAbi as Abi, "requestPayment", [id, payee, amount, purposeHash]);
  }
  release(id: Hex, amount: bigint) {
    return this.send("agent", this.address, treasuryAbi as Abi, "release", [id, amount]);
  }
  recordSettlement(id: Hex, txHash: Hex) {
    return this.send("agent", this.address, treasuryAbi as Abi, "recordSettlement", [id, txHash]);
  }
  returnFunds(id: Hex) {
    return this.send("agent", this.address, treasuryAbi as Abi, "returnFunds", [id]);
  }
  /** Stand-in HSP only: the real token transfer that stands for HSP's payment. */
  async transferFromAgent(to: Address, amount: bigint) {
    return this.send("agent", await this.token(), erc20Abi, "transfer", [to, amount]);
  }
  /** One-time setup: the standing allowance that returnFunds needs (SPEC.md:100). */
  async approveTreasuryFromAgent() {
    return this.send("agent", await this.token(), erc20Abi, "approve", [this.address, maxUint256]);
  }
  voteBySig(id: Hex, support: boolean, signature: Hex) {
    return this.send("relayer", this.address, treasuryAbi as Abi, "voteBySig", [id, support, signature]);
  }
  voteBySigFor(id: Hex, backer: Address, support: boolean, signature: Hex) {
    return this.send("relayer", this.address, treasuryAbi as Abi, "voteBySigFor", [id, backer, support, signature]);
  }
  close(id: Hex) {
    return this.send("relayer", this.address, treasuryAbi as Abi, "close", [id]);
  }
}
