let customTestMailer = null;

export function setAdminMailerForTesting(fn) {
  customTestMailer = typeof fn === "function" ? fn : null;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function extractEmailAddress(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/<([^>]+)>/);
  return (m ? m[1] : s).trim();
}

async function sendViaHttpsEmailApi({ to, subject, html, text }) {
  const fromName = "RockGPT Security Alerts";
  const configuredFrom = String(
    process.env.ADMIN_ALERT_FROM || process.env.EMAIL_FROM || ""
  ).trim();
  const smtpAddr = String(process.env.EMAIL_USER || "").trim();

  // 1. Resend HTTPS API (https://api.resend.com/emails)
  const resendKey = String(process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const fromHeader = configuredFrom || "RockGPT Security Alerts <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [to],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Resend API ${res.status}: ${body?.message || body?.name || "request failed"}`);
    }
    return { sent: true, provider: "resend", transport: "https", id: body?.id || null };
  }

  // 2. Brevo HTTPS API (https://api.brevo.com/v3/smtp/email)
  const brevoKey = String(process.env.BREVO_API_KEY || "").trim();
  if (brevoKey) {
    const senderEmail = extractEmailAddress(configuredFrom) || smtpAddr || to;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: fromName, email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Brevo API ${res.status}: ${body?.message || body?.code || "request failed"}`);
    }
    return { sent: true, provider: "brevo", transport: "https", id: body?.messageId || null };
  }

  // 3. SendGrid HTTPS API (https://api.sendgrid.com/v3/mail/send)
  const sendgridKey = String(process.env.SENDGRID_API_KEY || "").trim();
  if (sendgridKey) {
    const senderEmail = extractEmailAddress(configuredFrom) || smtpAddr;
    if (!senderEmail) {
      throw new Error("SendGrid requires ADMIN_ALERT_FROM or EMAIL_FROM sender address");
    }
    const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sendgridKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: senderEmail, name: fromName },
        subject,
        content: [
          { type: "text/plain", value: text },
          { type: "text/html", value: html },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`SendGrid API ${res.status}: ${errText.slice(0, 180) || "request failed"}`);
    }
    return {
      sent: true,
      provider: "sendgrid",
      transport: "https",
      id: res.headers.get("x-message-id") || null,
    };
  }

  // 4. Postmark HTTPS API (https://api.postmarkapp.com/email)
  const postmarkToken = String(
    process.env.POSTMARK_SERVER_TOKEN || process.env.POSTMARK_API_KEY || ""
  ).trim();
  if (postmarkToken) {
    const senderEmail = extractEmailAddress(configuredFrom) || smtpAddr;
    if (!senderEmail) {
      throw new Error("Postmark requires ADMIN_ALERT_FROM or EMAIL_FROM sender address");
    }
    const res = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        "X-Postmark-Server-Token": postmarkToken,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        From: `${fromName} <${senderEmail}>`,
        To: to,
        Subject: subject,
        HtmlBody: html,
        TextBody: text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Postmark API ${res.status}: ${body?.Message || "request failed"}`);
    }
    return { sent: true, provider: "postmark", transport: "https", id: body?.MessageID || null };
  }

  return {
    sent: false,
    provider: null,
    transport: "https_required",
    reason: "No HTTPS email API key configured (set RESEND_API_KEY, BREVO_API_KEY, SENDGRID_API_KEY, or POSTMARK_SERVER_TOKEN). SMTP is disabled for admin alerts.",
  };
}

export async function sendAdminSecurityAlert({
  to,
  eventType, // "failed_attempt" | "blocked" | "new_login" | "device_revoked" | "step_up_failed" | "test_alert"
  ip = "unknown",
  deviceLabel = "Trusted Browser",
  userAgent = "",
  details = "",
}) {
  const recipient = String(process.env.ADMIN_ALERT_EMAIL || to || "").trim();
  if (!recipient) return { sent: false, reason: "missing_recipient" };

  const titles = {
    failed_attempt: "Security Alert: Failed RockGPT Admin Authentication Attempt",
    blocked: "CRITICAL: RockGPT Admin Access Locked for 6 Hours",
    new_login: "Notice: New RockGPT Admin Login",
    step_up_failed: "CRITICAL: Failed TOTP Step-Up Verification (Session Terminated)",
    device_revoked: "Security Notice: Admin Trusted Device Revoked",
    test_alert: "Verification: RockGPT Admin HTTPS Security Alert",
  };

  const subject = titles[eventType] || "RockGPT Admin Security Alert";
  const timestamp = new Date().toISOString();

  const text = [
    subject,
    `Event: ${eventType}`,
    `Time (UTC): ${timestamp}`,
    `Client IP: ${ip}`,
    `Device: ${deviceLabel}`,
    userAgent ? `User Agent: ${userAgent.slice(0, 140)}` : "",
    details ? `Details: ${details}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; border: 1px solid #e4e4e7; border-radius: 10px; overflow: hidden; color: #0d0d0d; background: #ffffff;">
      <div style="background: #0d0d0d; color: #ffffff; padding: 16px 22px; font-weight: 600; font-size: 15px;">
        RockGPT Admin Security Alert
      </div>
      <div style="padding: 20px 22px; font-size: 14px; line-height: 1.55;">
        <p style="margin: 0 0 12px; font-weight: 600;">${escapeHtml(subject)}</p>
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 14px;">
          <tr><td style="padding: 6px 0; color: #52525b;">Event</td><td style="padding: 6px 0; font-weight: 500;">${escapeHtml(eventType)}</td></tr>
          <tr><td style="padding: 6px 0; color: #52525b;">Time (UTC)</td><td style="padding: 6px 0; font-family: monospace;">${escapeHtml(timestamp)}</td></tr>
          <tr><td style="padding: 6px 0; color: #52525b;">Client IP</td><td style="padding: 6px 0; font-family: monospace;">${escapeHtml(ip)}</td></tr>
          <tr><td style="padding: 6px 0; color: #52525b;">Device</td><td style="padding: 6px 0;">${escapeHtml(deviceLabel)}</td></tr>
          ${userAgent ? `<tr><td style="padding: 6px 0; color: #52525b;">User Agent</td><td style="padding: 6px 0;">${escapeHtml(userAgent.slice(0, 140))}</td></tr>` : ""}
          ${details ? `<tr><td style="padding: 6px 0; color: #52525b;">Details</td><td style="padding: 6px 0;">${escapeHtml(details)}</td></tr>` : ""}
        </table>
        <p style="margin: 0; font-size: 12px; color: #71717a;">
          If this was not you, revoke compromised sessions/devices immediately or run <code>npm run admin:unblock</code> after remediation.
        </p>
      </div>
    </div>
  `;

  try {
    if (customTestMailer) {
      await customTestMailer({ to: recipient, subject, eventType, ip, deviceLabel, details, timestamp });
      return { sent: true, provider: "test", transport: "test" };
    }
    const res = await sendViaHttpsEmailApi({ to: recipient, subject, html, text });
    if (!res.sent) {
      console.warn("[AdminMailer] Alert not sent:", res.reason);
    }
    return res;
  } catch (err) {
    console.warn("[AdminMailer] HTTPS API alert error:", err?.message || err);
    return { sent: false, transport: "https", reason: err?.message || "dispatch_failed" };
  }
}
