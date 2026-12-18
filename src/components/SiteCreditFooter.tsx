const GEKKOTECH_URL = "https://gekkotech.co.za";

type SiteCreditFooterProps = {
  /** Extra class for layout contexts (login hero vs app shell). */
  className?: string;
};

/**
 * Subtle site credit for GekkoTech backlinks (GT-879).
 * Link is nofollow — client site, Bucket 2.
 */
export function SiteCreditFooter({ className }: SiteCreditFooterProps) {
  return (
    <footer className={["site-credit-footer", className].filter(Boolean).join(" ")}>
      <p className="site-credit-footer__text">
        © 2026 Kruispad · Supported by{" "}
        <a
          href={GEKKOTECH_URL}
          rel="nofollow noopener"
          target="_blank"
        >
          GekkoTech
        </a>
      </p>
    </footer>
  );
}
