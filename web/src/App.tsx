import { createRootRoute, createRoute, createRouter, Link, Outlet, RouterProvider } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Landmark, type LucideIcon, Vote } from "lucide-react";
import { chainLabel } from "./chains";
import { POLL_MS } from "./config";
import { getTreasury } from "./lib/api";
import { shortAddr } from "./lib/format";
import { Brand, NetworkChip } from "./components/brand";
import { StatusLine } from "./components/StatusLine";
import { Wallet } from "./components/Wallet";
import { FOCUS_RING } from "./components/portal";
import { cn } from "./lib/utils";
import { AboutPage } from "./pages/AboutPage";
import { BillPage } from "./pages/BillPage";
import { PaymentPage } from "./pages/PaymentPage";
import { TreasuryPage } from "./pages/TreasuryPage";
import { VotePage } from "./pages/VotePage";

const NAV: { to: "/" | "/vote" | "/about"; label: string; icon: LucideIcon }[] = [
  { to: "/about", label: "Overview", icon: BookOpen },
  { to: "/", label: "Treasury", icon: Landmark },
  { to: "/vote", label: "Vote", icon: Vote },
];

// Rail item: blue tint and a 3 px bar on the active row.
const RAIL_ITEM = cn(
  "group relative flex items-center gap-3 rounded-lg px-2.5 py-2.5 font-medium text-[13.5px] transition-[transform,color,background-color] duration-150 ease-out active:scale-[0.96] md:py-2",
  "text-foreground/80 hover:bg-muted hover:text-foreground",
  "[&.active]:bg-primary/10 [&.active]:font-semibold [&.active]:text-ring",
  FOCUS_RING,
);

function NavLinks() {
  return (
    <>
      {NAV.map(({ to, label, icon: Icon }) => (
        <Link key={to} to={to} className={RAIL_ITEM} activeOptions={{ exact: true }}>
          <span className="absolute top-1.5 bottom-1.5 left-0 hidden w-[3px] rounded-r-full bg-primary group-[.active]:block" />
          <Icon className="h-[17px] w-[17px] shrink-0" strokeWidth={1.9} />
          {label}
        </Link>
      ))}
    </>
  );
}

// Phones: a bottom tab bar in thumb reach, instead of the rail.
const TAB_ITEM = cn(
  "flex min-h-14 flex-col items-center justify-center gap-1 font-medium text-[11px] text-muted-foreground transition-colors duration-150 active:scale-[0.96]",
  "[&.active]:font-semibold [&.active]:text-primary",
  FOCUS_RING,
);

function TabBar() {
  return (
    <nav
      aria-label="Pages"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-border border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      {NAV.map(({ to, label, icon: Icon }) => (
        <Link key={to} to={to} className={TAB_ITEM} activeOptions={{ exact: true }}>
          <Icon className="size-5" strokeWidth={1.9} />
          {label}
        </Link>
      ))}
    </nav>
  );
}

const HOW = [
  "Backers deposit and fix a monthly budget.",
  "Bills inside the budget are paid at once.",
  "Larger bills wait for a vote weighted by deposit.",
];

function RailFooter() {
  const t = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const explorer = t.data ? chainLabel(t.data.chainId).explorer : null;
  return (
    <div className="mt-auto space-y-4">
      <div className="px-1">
        <p className="font-semibold text-[10px] text-muted-foreground uppercase tracking-[0.6px]">How Dol works</p>
        <p className="mt-2 text-[12px] text-foreground/75 leading-relaxed">{HOW.join(" ")}</p>
      </div>
      {t.data && (
        <div className="px-1 text-[11.5px] text-muted-foreground">
          <p className="font-medium text-foreground">Treasury contract</p>
          {explorer ? (
            <a className="mt-0.5 block font-mono text-primary hover:underline" href={`${explorer}/address/${t.data.treasury}`} target="_blank" rel="noreferrer">
              {shortAddr(t.data.treasury)}
            </a>
          ) : (
            <p className="mt-0.5 font-mono">{shortAddr(t.data.treasury)}</p>
          )}
        </div>
      )}
    </div>
  );
}

function Footer() {
  return (
    <footer className="mx-auto w-full max-w-6xl px-3 pb-28 text-[11.5px] text-muted-foreground sm:px-4 md:px-8 md:pb-10">
      <div className="flex flex-col gap-1 border-border border-t pt-5 md:flex-row md:justify-between">
        <p>The money sits in the treasury contract. The server relays votes and pays only what the contract has approved.</p>
        <StatusLine />
      </div>
    </footer>
  );
}

function Layout() {
  return (
    <div className="flex min-h-svh bg-muted">
      <aside className="sticky top-0 hidden h-svh w-[248px] shrink-0 flex-col border-border border-r bg-card px-3.5 py-5 md:flex">
        <div className="px-1.5">
          <Brand />
        </div>
        <nav className="mt-7 flex flex-col gap-0.5">
          <div className="mb-1.5 px-2.5 font-semibold text-[10px] text-muted-foreground uppercase tracking-[1px]">Treasury</div>
          <NavLinks />
        </nav>
        <RailFooter />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-border border-b bg-background/80 px-3 backdrop-blur sm:px-4 md:px-8">
          <div className="md:hidden">
            <Brand compact />
          </div>
          <NetworkChip className="hidden sm:inline-flex" />
          <div className="ml-auto flex items-center gap-2">
            <Wallet />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-3 pt-5 pb-8 sm:px-4 md:px-8 md:pt-8">
          <Outlet />
        </main>
        <Footer />
        <TabBar />
      </div>
    </div>
  );
}

const rootRoute = createRootRoute({ component: Layout });
const treasuryRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: TreasuryPage });
const voteRoute = createRoute({ getParentRoute: () => rootRoute, path: "/vote", component: VotePage });
// Not in NAV: the QR code opens it directly (/bill?code=…).
const billRoute = createRoute({ getParentRoute: () => rootRoute, path: "/bill", component: BillPage });
const aboutRoute = createRoute({ getParentRoute: () => rootRoute, path: "/about", component: AboutPage });
const paymentRoute = createRoute({ getParentRoute: () => rootRoute, path: "/payments/$id", component: PaymentPage });

export const router = createRouter({ routeTree: rootRoute.addChildren([treasuryRoute, voteRoute, billRoute, paymentRoute, aboutRoute]) });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export function App() {
  return <RouterProvider router={router} />;
}
