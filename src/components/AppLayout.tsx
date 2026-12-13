import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/auth/useAuth";
import { ROLE_LABELS, type AppRole } from "@/lib/types";

const NAV: { to: string; label: string; roles: AppRole[] | "all" }[] = [
  { to: "/", label: "Dashboard", roles: "all" },
  { to: "/requests/new", label: "New Request", roles: ["requestor", "admin"] },
  { to: "/my-requests", label: "My Requests", roles: ["requestor", "admin"] },
  { to: "/queues/approval", label: "Approval Queue", roles: ["approver_1", "approver_2"] },
  { to: "/queues/payment", label: "Payment Queue", roles: ["finance"] },
  { to: "/queues/filing", label: "Filing Queue", roles: ["admin"] },
  { to: "/all-requests", label: "All Requests", roles: ["admin", "viewer"] },
  { to: "/admin/users", label: "Users", roles: ["admin"] },
];

export function AppLayout() {
  const { profile, signOut, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const fromGekkoflow = new URLSearchParams(location.search).get("from") === "gekkoflow";
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setNavOpen(false);
  }, [location.pathname]);

  const links = useMemo(() => {
    const role = profile?.role;
    if (!role) return [];
    return NAV.filter((item) => item.roles === "all" || item.roles.includes(role));
  }, [profile?.role]);

  return (
    <div className="app-shell">
      <aside className={`sidebar${navOpen ? " is-open" : ""}`}>
        <div className="sidebar-top">
          <div className="brand-block">
            <img
              className="brand-logo"
              src="/kruispad-logo.png"
              alt="Kruispad Hazeldean Gemeente"
              width={52}
              height={52}
            />
            <div>
              <div className="brand">Kruispad</div>
              <div className="brand-sub">Payment Requests</div>
            </div>
          </div>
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
        <div id="app-nav" className="sidebar-collapse">
          <nav className="sidebar-nav">
            {links.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}
                end={item.to === "/"}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-footer">
            <div style={{ fontWeight: 700, color: "#ffffff" }}>
              {profile?.full_name || user?.email}
            </div>
            <div>{profile ? ROLE_LABELS[profile.role] : "…"}</div>
            {fromGekkoflow && (
              <a
                href="https://gekkoflow.com"
                style={{
                  display: "inline-block",
                  marginTop: "0.75rem",
                  color: "#ffffff",
                  fontWeight: 700,
                }}
              >
                ← Back to GekkoFlow
              </a>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              style={{
                marginTop: "0.85rem",
                color: "#ffffff",
                borderColor: "rgba(255,255,255,0.35)",
              }}
              onClick={() => void signOut().then(() => navigate("/login"))}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
