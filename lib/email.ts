/**
 * Sends email through Resend (https://resend.com) using its REST API.
 * Set RESEND_API_KEY and EMAIL_FROM (an address on a domain verified in Resend).
 * Without them, nothing is sent: in development the message is logged, in
 * production only the recipient and subject are logged (never the reset link).
 * To use another provider, change only this function.
 */
export async function sendEmail(params: { to: string; subject: string; text: string }): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;

  if (!key || !from) {
    if (process.env.NODE_ENV === "production") {
      console.warn(`[email not configured] To: ${params.to} | Subject: ${params.subject}`);
    } else {
      console.log(`[mock email] To: ${params.to} | Subject: ${params.subject}\n${params.text}`);
    }
    return;
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [params.to], subject: params.subject, text: params.text }),
  });
  if (!res.ok) {
    throw new Error(`Email send failed (${res.status}): ${await res.text()}`);
  }
}
