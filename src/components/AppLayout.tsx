import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import {
  CheckSquare,
  ChevronRight,
  FilePlus,
  Files,
  LayoutDashboard,
  List,
  Pin,
  PinOff,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/auth/useAuth";
import { SiteCreditFooter } from "@/components/SiteCreditFooter";
import {
  SIDEBAR_BRAND_SUBTITLE,
  SIDEBAR_BRAND_TITLE,
  readSidebarPrefs,
  setSidebarPinned,
  sidebarHeaderControl,
  type SidebarPrefs,
} from "@/lib/sidebarPrefs";
import { ROLE_LABELS, type AppRole } from "@/lib/types";

const NAV: {
  to: string;
  label: string;
  roles: AppRole[] | "all";
  icon: LucideIcon;
}[] = [
  { to: "/", label: "Dashboard", roles: "all", icon: LayoutDashboard },
  { to: "/requests/new", label: "New Request", roles: ["requestor", "admin"], icon: FilePlus },
  { to: "/my-requests", label: "My Requests", roles: ["requestor", "admin"], icon: Files },
  {
    to: "/queues/approval",
    label: "Approval Queue",
    roles: ["approver_1", "approver_2"],
    icon: CheckSquare,
  },
  { to: "/queues/payment", label: "Payment Queue", roles: ["finance"], icon: Wallet },
  { to: "/all-requests", label: "All Requests", roles: ["admin"], icon: List },
  { to: "/admin/users", label: "Users", roles: ["admin"], icon: Users },
];

export function AppLayout() {
  const { profile, signOut, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  const [prefs, setPrefs] = useState<SidebarPrefs>(() => readSidebarPrefs());
  const [flyoutOpen, setFlyoutOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setNavOpen(false);
    setFlyoutOpen(false);
  }, [location.pathname]);

  const links = useMemo(() => {
    const role = profile?.role;
    if (!role) return [];
    return NAV.filter((item) => item.roles === "all" || item.roles.includes(role));
  }, [profile?.role]);

  const pinned = prefs.pinned;
  const desktopExpanded = pinned || flyoutOpen;
  const headerControl = sidebarHeaderControl({ pinned, flyoutOpen });

  function persistPinned(nextPinned: boolean) {
    setPrefs(setSidebarPinned(nextPinned));
    if (nextPinned) setFlyoutOpen(false);
  }

  return (
    <div
      className={clsx("app-shell", !pinned && "is-sidebar-unpinned")}
      data-sidebar-pinned={pinned ? "true" : "false"}
    >
      <aside
        className={clsx(
          "sidebar",
          navOpen && "is-open",
          !pinned && "is-unpinned",
          desktopExpanded && "is-expanded",
          !pinned && flyoutOpen && "is-flyout",
        )}
        onMouseEnter={() => {
          if (!pinned) setFlyoutOpen(true);
        }}
        onMouseLeave={() => {
          if (!pinned) setFlyoutOpen(false);
        }}
      >
        <div className="sidebar-top">
          <div className="brand-block">
            <img
              className="brand-logo"
              src="/kruispad-logo.png"
              alt="Kruispad Hazeldean Gemeente"
              width={40}
              height={40}
            />
            <div className="brand-copy">
              <div className="brand">{SIDEBAR_BRAND_TITLE}</div>
              <div className="brand-sub">{SIDEBAR_BRAND_SUBTITLE}</div>
            </div>
          </div>
          <div className="sidebar-controls">
            {/*
              GekkoFlow pattern: one subtle desktop control.
              Collapsed rail → ChevronRight; hover-expanded → PinOff; pinned → Pin.
              Click always toggles pin (hover expands temporarily when unpinned).
            */}
            <button
              type="button"
              className="sidebar-control-btn sidebar-desktop-only"
              aria-pressed={pinned}
              aria-label={
                headerControl === "pin"
                  ? "Unpin sidebar"
                  : headerControl === "chevron"
                    ? "Expand and pin sidebar"
                    : "Pin sidebar open"
              }
              title={
                headerControl === "pin"
                  ? "Unpin sidebar"
                  : headerControl === "chevron"
                    ? "Expand and pin sidebar"
                    : "Pin sidebar open"
              }
              onClick={() => persistPinned(!pinned)}
            >
              {headerControl === "pin" ? (
                <Pin size={16} aria-hidden />
              ) : headerControl === "chevron" ? (
                <ChevronRight size={16} aria-hidden />
              ) : (
                <PinOff size={16} aria-hidden />
              )}
            </button>
            <button
              type="button"
              className="nav-toggle"
              aria-expanded={navOpen}
              aria-controls="app-nav"
              onClick={() => setNavOpen((open) => !open)}
            >
              {navOpen ? "Close" : "Menu"}
            </button>
          </div>
        </div>
        <div id="app-nav" className="sidebar-collapse">
          <nav className="sidebar-nav">
            {links.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
                  end={item.to === "/"}
                  title={item.label}
                  aria-label={item.label}
                >
                  <Icon className="nav-link-icon" size={18} aria-hidden />
                  <span className="nav-link-label">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
          <div className="sidebar-footer">
            <div className="sidebar-user-name">{profile?.full_name || user?.email}</div>
            <div className="sidebar-user-role">{profile ? ROLE_LABELS[profile.role] : "…"}</div>
            <button
              type="button"
              className="btn btn-ghost sidebar-signout"
              onClick={() => void signOut().then(() => navigate("/login"))}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="main-inner">
          <Outlet />
        </div>
        <SiteCreditFooter />
      </main>
    </div>
  );
}
