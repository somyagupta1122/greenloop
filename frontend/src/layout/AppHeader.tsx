import { ThemeToggleButton } from "@/components/common/ThemeToggleButton";
import GlobalSearch from "@/components/header/GlobalSearch";
import NotificationDropdown from "@/components/header/NotificationDropdown";
import UserDropdown from "@/components/header/UserDropdown";
import { useSidebar } from "@/context/SidebarContext.helpers";
import { useAuth } from "@/context/AuthContext.helpers";
import { SearchIcon, ShoppingCartIcon } from "@/icons";
import { api } from "@/lib/api";
import { cn } from "@/utils";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";

const AppHeader: React.FC<{ overlay?: boolean; lightOverlay?: boolean }> = ({ overlay = false, lightOverlay = false }) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [cartCount, setCartCount] = useState<number | null>(null);
  const [receiverSearchInput, setReceiverSearchInput] = useState(searchParams.get("q") || "");
  const { isMobileOpen, toggleSidebar, toggleMobileSidebar } = useSidebar();

  const activeDemandParam = searchParams.get("demand");
  const isReceiverDemandDetails = location.pathname === "/app/receiver/demand" && Boolean(activeDemandParam);

  useEffect(() => {
    if (user?.activeWorkspace === "receiver") {
      setReceiverSearchInput(searchParams.get("q") || "");
    }
  }, [searchParams, user?.activeWorkspace]);

  const handleToggleSidebar = () => {
    if (window.innerWidth >= 1280) toggleSidebar();
    else toggleMobileSidebar();
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (user?.activeWorkspace !== "receiver") return;
    let active = true;
    const updateCount = async () => {
      try {
        const result = await api<{ cart: { itemCount: number } }>("/cart", "GET", undefined, { skipEtag: true });
        if (active) setCartCount(result.cart.itemCount);
      } catch {
        if (active) setCartCount(null);
      }
    };
    void updateCount();
    const interval = window.setInterval(() => { void updateCount(); }, 15000);
    window.addEventListener("greenloop:cart-updated", updateCount);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("greenloop:cart-updated", updateCount);
    };
  }, [user?.activeWorkspace, user?.id]);

  return (
    <header className={overlay
      ? `absolute inset-x-0 top-0 z-99999 flex w-full border-b text-white ${lightOverlay ? "border-white/10 bg-[#17251d]/40 backdrop-blur-sm" : "border-white/15 bg-[#17251d]/20 backdrop-blur-md"}`
      : "sticky top-0 z-99999 flex w-full border-b border-[#e7e5de] bg-[#f6f5f0]/95 backdrop-blur-sm"}>
      <div className="flex w-full items-center gap-2 px-3 py-3 sm:gap-4 sm:px-6 xl:gap-6 xl:px-8">
        <button
          type="button"
          onClick={handleToggleSidebar}
          className={overlay
            ? "flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/30 bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/20 sm:size-10"
            : "flex size-9 shrink-0 items-center justify-center rounded-lg border border-[#deded5] text-[#526157] transition-colors hover:bg-[#e9eee8] sm:size-10"}
          aria-label={isMobileOpen ? "Close navigation" : "Open navigation"}
        >
          {isMobileOpen ? <span aria-hidden="true" className="text-xl">×</span> : <span aria-hidden="true" className="text-lg">☰</span>}
        </button>

        <Link to="/app" className="shrink-0 flex items-center">
          <img src="/images/logo/logo.svg" alt="GreenLoop" width={96} height={28} className={overlay ? "brightness-0 invert" : ""} />
        </Link>

        <div className="hidden min-w-0 flex-1 xl:block">
          {isReceiverDemandDetails ? (
            <div className="flex items-center gap-2 text-sm sm:text-base">
              <Link
                to="/app/receiver/demand"
                className="font-medium text-[#556959] transition hover:text-[#182e20] dark:text-[#a0b5a5] dark:hover:text-white"
              >
                Material Requests
              </Link>
              <span className="text-[#a0b0a4] dark:text-steel-600">›</span>
              <span className="font-bold text-[#14261a] dark:text-white">
                {activeDemandParam}
              </span>
            </div>
          ) : user?.activeWorkspace === "receiver" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const q = receiverSearchInput.trim();
                navigate(`/app/receiver/overview${q ? `?q=${encodeURIComponent(q)}` : ""}`);
              }}
            >
              <div className="relative max-w-[390px]">
                <span className="pointer-events-none absolute inset-s-3.5 top-1/2 -translate-y-1/2 text-[#7d877e]">
                  <SearchIcon className="size-4" />
                </span>
                <input
                  type="text"
                  value={receiverSearchInput}
                  onChange={(e) => setReceiverSearchInput(e.target.value)}
                  placeholder="Search materials, steel, bricks, timber..."
                  className={overlay
                    ? "h-10 w-full rounded-full border border-white/70 bg-white/95 py-2.5 ps-10 pe-16 text-sm text-[#28342b] placeholder:text-[#818980] shadow-lg shadow-black/10 transition-colors focus:border-[#548866] focus:ring-3 focus:ring-[#548866]/10 focus:outline-hidden"
                    : "h-10 w-full rounded-lg border border-[#deded5] bg-white py-2.5 ps-10 pe-16 text-sm text-[#28342b] placeholder:text-[#818980] transition-colors focus:border-[#548866] focus:ring-3 focus:ring-[#548866]/10 focus:outline-hidden"}
                />
                {receiverSearchInput ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReceiverSearchInput("");
                      navigate("/app/receiver/overview");
                    }}
                    className="absolute inset-e-9 top-1/2 -translate-y-1/2 text-xs font-bold text-[#737c74] hover:text-[#28342b]"
                    aria-label="Clear search"
                  >
                    ✕
                  </button>
                ) : null}
                <button type="button" onClick={() => setSearchOpen(true)} className="absolute inset-e-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-[#e5e3dc] bg-[#f6f5f0] px-1.5 py-1 text-[10px] text-[#737c74]" aria-label="Open search">
                  <span>⌘</span><span>K</span>
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); setSearchOpen(true); }}>
              <div className="relative max-w-[390px]">
                <span className="pointer-events-none absolute inset-s-3.5 top-1/2 -translate-y-1/2 text-[#7d877e]">
                  <SearchIcon className="size-4" />
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  readOnly
                  onFocus={() => setSearchOpen(true)}
                  onClick={() => setSearchOpen(true)}
                  placeholder={t("header.searchPlaceholder")}
                  className={overlay
                    ? "h-10 w-full cursor-pointer rounded-full border border-white/70 bg-white/95 py-2.5 ps-10 pe-14 text-sm text-[#28342b] placeholder:text-[#818980] shadow-lg shadow-black/10 transition-colors focus:border-[#548866] focus:ring-3 focus:ring-[#548866]/10 focus:outline-hidden"
                    : "h-10 w-full cursor-pointer rounded-lg border border-[#deded5] bg-white py-2.5 ps-10 pe-14 text-sm text-[#28342b] placeholder:text-[#818980] transition-colors focus:border-[#548866] focus:ring-3 focus:ring-[#548866]/10 focus:outline-hidden"}
                />
                <button type="button" onClick={() => setSearchOpen(true)} className="absolute inset-e-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-[#e5e3dc] bg-[#f6f5f0] px-1.5 py-1 text-[10px] text-[#737c74]" aria-label="Open search">
                  <span>⌘</span><span>K</span>
                </button>
              </div>
            </form>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className={overlay
            ? "ms-auto inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/15 sm:size-9 xl:hidden"
            : cn(
                "ms-auto inline-flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors sm:size-9 xl:size-10",
                isReceiverDemandDetails
                  ? "border-[#deded5] bg-white text-[#526157] shadow-xs hover:bg-[#e9eee8] dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
                  : "border-transparent text-[#526157] hover:bg-[#e9eee8] xl:hidden"
              )}
          aria-label="Search GreenLoop"
        >
          <SearchIcon className="size-4.5 sm:size-5" />
        </button>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          {user?.activeWorkspace === "receiver" && (
            <Link
              to="/app/receiver/cart"
              className={cn(
                "group relative flex size-8 items-center justify-center rounded-lg border transition-all active:scale-95 sm:size-9 xl:size-10",
                overlay
                  ? "border-white/25 bg-white/10 text-white backdrop-blur-md hover:border-white/40 hover:bg-white/20"
                  : "border-[#deded5] bg-white text-[#526157] shadow-xs hover:border-[#b5c2b9] hover:bg-[#e9eee8] dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
              )}
              aria-label={`Cart${cartCount ? `, ${cartCount} items` : ""}`}
            >
              <ShoppingCartIcon className="size-5 shrink-0 transition-transform duration-200 group-hover:scale-110" />
              {cartCount !== null && cartCount > 0 ? (
                <span className="absolute -top-1 -end-1 z-10 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#f59e0b] px-1 text-[9px] font-black leading-none text-[#1b1c1d] shadow-sm ring-1.5 ring-white dark:ring-[#101913]">
                  {cartCount > 99 ? "99+" : cartCount}
                </span>
              ) : (
                <span className="absolute -top-1 -end-1 z-10 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#16733d] px-0.5 text-[9px] font-bold leading-none text-white ring-1 ring-white dark:ring-[#101913]">
                  0
                </span>
              )}
            </Link>
          )}
          <ThemeToggleButton />
          <NotificationDropdown />
          <UserDropdown overlay={overlay} />
        </div>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
    </header>
  );
};

export default AppHeader;
