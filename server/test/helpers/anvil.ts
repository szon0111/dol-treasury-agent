import {
  createTestClient,
  defineChain,
  erc20Abi,
  http,
  maxUint256,
  publicActions,
  toHex,
  walletActions,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { mnemonicToAccount, type HDAccount } from "viem/accounts";
import { Treasury } from "../../src/chain/treasury";

export const USD = 1_000_000n;
const MNEMONIC = "test test test test test test test test test test test junk";
const ROLES = ["founder", "agent", "relayer", "b50", "b30", "b20", "vendor"] as const;
export type Role = (typeof ROLES)[number];
type Artifact = { abi: Abi; bytecode: { object: Hex } };

async function artifact(path: string): Promise<Artifact> {
  const file = Bun.file(new URL(`../../../contracts/out/${path}`, import.meta.url));
  if (!(await file.exists())) throw new Error(`missing ${path}: run forge build --root contracts`);
  return file.json();
}

export interface Fixture {
  rpcUrl: string;
  chainId: number;
  treasury: Address;
  token: Address;
  mockUsdAbi: Abi;
  treasuryAbi: Abi;
  accounts: Record<Role, HDAccount>;
  keys: Record<Role, Hex>;
  addr: Record<Role, Address>;
  /** viem test client with public and wallet actions; its full type is very long. */
  client: any;
  write(who: Role, address: Address, abi: Abi, functionName: string, args: readonly unknown[]): Promise<Hex>;
  warp(seconds: number): Promise<void>;
  stop(): void;
}

export async function startAnvil(o: { checkPayee?: boolean; fund?: boolean; budget?: bigint } = {}): Promise<Fixture> {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const proc = Bun.spawn(["anvil", "--port", String(port), "--silent"], { stdout: "ignore", stderr: "ignore" });
  const rpcUrl = `http://127.0.0.1:${port}`;
  const chain = defineChain({
    id: 31337,
    name: "anvil",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  const client = createTestClient({ chain, mode: "anvil", transport: http(rpcUrl) })
    .extend(publicActions)
    .extend(walletActions);
  for (let i = 0; ; i++) {
    try {
      await client.getChainId();
      break;
    } catch {
      if (i > 100) {
        proc.kill();
        throw new Error("anvil did not start; is it on PATH?");
      }
      await Bun.sleep(100);
    }
  }
  const accounts = Object.fromEntries(
    ROLES.map((r, i) => [r, mnemonicToAccount(MNEMONIC, { addressIndex: i })]),
  ) as Record<Role, HDAccount>;
  const keys = Object.fromEntries(ROLES.map((r) => [r, toHex(accounts[r].getHdKey().privateKey!)])) as Record<Role, Hex>;
  const addr = Object.fromEntries(ROLES.map((r) => [r, accounts[r].address])) as Record<Role, Address>;

  const write = async (who: Role, address: Address, abi: Abi, functionName: string, args: readonly unknown[]) => {
    const hash = await client.writeContract({ account: accounts[who], address, abi, functionName, args } as never);
    const r = await client.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} reverted`);
    return hash as Hex;
  };
  const deploy = async (a: Artifact, args: readonly unknown[]) => {
    const hash = await client.deployContract({ account: accounts.founder, abi: a.abi, bytecode: a.bytecode.object, args } as never);
    return (await client.waitForTransactionReceipt({ hash })).contractAddress as Address;
  };
  const warp = async (seconds: number) => {
    await client.increaseTime({ seconds });
    await client.mine({ blocks: 1 });
  };

  const usdArt = await artifact("MockUSD.sol/MockUSD.json");
  const tArt = await artifact("DolTreasury.sol/DolTreasury.json");
  const token = await deploy(usdArt, [6]);
  const treasury = await deploy(tArt, [token, addr.founder, addr.agent, o.budget ?? 20n * USD, 180n, 500n, 60n, o.checkPayee ?? true]);
  await write("agent", token, erc20Abi, "approve", [treasury, maxUint256]);
  if (o.fund !== false) {
    for (const [who, amount] of [["b50", 50n], ["b30", 30n], ["b20", 20n]] as const) {
      await write(who, token, usdArt.abi, "mint", [addr[who], amount * USD]);
      await write(who, token, erc20Abi, "approve", [treasury, maxUint256]);
      await write(who, treasury, tArt.abi, "deposit", [amount * USD]);
    }
    await write("founder", treasury, tArt.abi, "closeFunding", []);
    await warp(60);
    await write("founder", treasury, tArt.abi, "start", []);
  }
  return {
    rpcUrl, chainId: 31337, treasury, token, mockUsdAbi: usdArt.abi, treasuryAbi: tArt.abi,
    accounts, keys, addr, client, write, warp, stop: () => proc.kill(),
  };
}

export const treasuryFor = (fx: Fixture) =>
  new Treasury({ rpcUrl: fx.rpcUrl, chainId: fx.chainId, address: fx.treasury, agentKey: fx.keys.agent, relayerKey: fx.keys.relayer });
