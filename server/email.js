export function isResetEmailConfigured(environment = process.env) {
  return Boolean(
    environment.RESEND_API_KEY &&
      environment.EMAIL_FROM &&
      environment.PUBLIC_BASE_URL,
  );
}

export async function sendPasswordResetEmail({ to, link }) {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM)
    throw new Error("Password reset email is not configured.");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: [to],
      subject: "Restablecer contraseña de Salud Integral",
      text: `Solicitaste restablecer tu contraseña. Abre este enlace antes de 30 minutos: ${link}\n\nSi no solicitaste el cambio, ignora este correo.`,
      html: `<p>Solicitaste restablecer tu contraseña.</p><p><a href="${link}">Crear una contraseña nueva</a></p><p>El enlace vence en 30 minutos. Si no solicitaste el cambio, ignora este correo.</p>`,
    }),
  });

  if (!response.ok)
    throw new Error(
      `Password reset email delivery failed (HTTP ${response.status}).`,
    );
}
