import { Link } from "react-router";

export const meta = () => [
  { title: "Privacy Policy — BatchIt" },
  { name: "description", content: "Privacy Policy for the BatchIt Shopify app." },
];

export default function PrivacyPolicyPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        width: "100%",
        boxSizing: "border-box",
        background: "linear-gradient(180deg, #f6f6f7 0%, #eef2f6 100%)",
        padding: "2.5rem 1.25rem",
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, sans-serif',
        color: "#202223",
      }}
    >
      <div
        style={{
          maxWidth: "820px",
          margin: "0 auto",
          background: "#ffffff",
          border: "1px solid #e1e3e5",
          borderRadius: "16px",
          padding: "2.25rem 2rem",
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.05)",
        }}
      >
        <div style={{ marginBottom: "1.5rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
          <span
            style={{
              display: "inline-block",
              padding: "4px 12px",
              borderRadius: "999px",
              background: "#e3f5ed",
              color: "#006e52",
              fontSize: "12px",
              fontWeight: "700",
              letterSpacing: "0.04em",
              textTransform: "uppercase",
            }}
          >
            BatchIt Legal
          </span>
          <Link
            to="/"
            style={{
              fontSize: "13px",
              fontWeight: "600",
              color: "#008060",
              textDecoration: "none",
            }}
          >
            ← Back to BatchIt
          </Link>
        </div>

        <h1 style={{ margin: "0 0 0.5rem 0", fontSize: "2rem", fontWeight: "800", color: "#202223" }}>
          Privacy Policy
        </h1>
        <p style={{ margin: "0 0 2rem 0", fontSize: "13px", color: "#6d7175" }}>
          Effective Date: December 4, 2026
        </p>

        <section style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            1. Overview
          </h2>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            BatchIt (&quot;we&quot;, &quot;our&quot;, or &quot;the App&quot;) provides bulk product
            catalog editing, scheduled updates, audit diffs, 1-click rollback, and automated rules
            for Shopify merchants. This Privacy Policy explains what data we access, how we use it,
            and how merchants can manage or delete their data.
          </p>
        </section>

        <section style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            2. Information We Access and Store
          </h2>
          <ul style={{ margin: 0, paddingLeft: "1.25rem", fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            <li>
              <strong>Store &amp; Authentication Data:</strong> Your Shopify store domain, OAuth
              session tokens, and basic merchant account identifiers provided by Shopify during app
              installation.
            </li>
            <li>
              <strong>Product Catalog Data:</strong> Product titles, descriptions, statuses,
              vendors, tags, variant prices, compare-at prices, SKUs, and product metafields
              accessed via the Shopify Admin API solely to perform actions you initiate or configure.
            </li>
            <li>
              <strong>Job History &amp; Rollback Snapshots:</strong> Batch job configurations,
              item-level before/after snapshots (for diff viewing, CSV/JSONL audit exports, and
              1-click rollback), saved filter presets, and automation rules.
            </li>
            <li>
              <strong>Billing &amp; Plan Usage:</strong> Your active subscription tier, Shopify
              subscription charge ID, and monthly bulk job count.
            </li>
          </ul>
        </section>

        <section style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            3. How We Use Your Data
          </h2>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            We use your store data strictly to operate BatchIt features: executing bulk edits,
            processing CSV/JSONL imports, running scheduled flash sales and auto-reverts, evaluating
            configured automation rules on Shopify webhooks, and providing rollback/audit history. We
            never sell, rent, or share merchant or store data with third parties for marketing or
            advertising.
          </p>
        </section>

        <section style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            4. Data Retention &amp; Deletion
          </h2>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            Batch job history and rollback snapshots are retained for the period corresponding to
            your plan (such as 7 days on Growth/Pro or 30 days on Scale/Plus) and while your store
            uses the App. When you uninstall BatchIt, active sessions are invalidated and store data
            is handled in accordance with Shopify&apos;s mandatory data deletion and privacy webhooks.
          </p>
        </section>

        <section style={{ marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            5. Security
          </h2>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            All communication between your browser, Shopify, and BatchIt is encrypted in transit
            using HTTPS/TLS. Access to store operations is authenticated via Shopify OAuth and
            App Bridge session tokens, and webhook payloads are verified using Shopify HMAC
            signatures.
          </p>
        </section>

        <section>
          <h2 style={{ fontSize: "1.1rem", fontWeight: "700", margin: "0 0 0.5rem 0" }}>
            6. Contact Us
          </h2>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: "1.65", color: "#44474a" }}>
            If you have questions about this Privacy Policy or wish to request data deletion, please
            contact our support team at the support email listed on the BatchIt Shopify App Store
            listing.
          </p>
        </section>
      </div>
    </div>
  );
}

