import "dotenv/config";
import { sendAdminSecurityAlert } from "../admin/mailer.js";

async function main() {
  const to = String(process.env.ADMIN_ALERT_EMAIL || process.argv[2] || "").trim();
  if (!to) {
    console.error("Set ADMIN_ALERT_EMAIL in rockgpt-backend/.env or pass recipient email as arg.");
    process.exit(1);
  }
  const result = await sendAdminSecurityAlert({
    to,
    eventType: "test_alert",
    ip: "198.51.100.44",
    deviceLabel: "CLI HTTPS Alert Proof",
    details: "Live verification that RockGPT admin security alerts dispatch via provider HTTPS REST API (SMTP disabled).",
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.sent) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
