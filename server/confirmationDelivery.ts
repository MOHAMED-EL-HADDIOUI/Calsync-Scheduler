export type ConfirmationChannel = "email" | "sms";
export type ConfirmationDeliveryStatus = "pending_configuration" | "sent" | "failed" | "not_requested";

type DeliveryConfig = {
  resendApiKey?: string;
  resendFromEmail?: string;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioFromNumber?: string;
};

type BookingConfirmationInput = {
  appointmentId: number;
  clientName: string;
  clientEmail: string;
  clientPhone?: string | null;
  smsConsent: boolean;
  appointmentTypeName: string;
  startAt: number;
  manageUrl: string;
  template?: ConfirmationTemplate;
};

export type ConfirmationTemplate = {
  emailSubject: string;
  emailBody: string;
  smsBody: string;
};

export const DEFAULT_CONFIRMATION_TEMPLATE: ConfirmationTemplate = {
  emailSubject: "Confirmed: {{appointmentType}} on {{appointmentTime}}",
  emailBody: "Hi {{clientName}}, your {{appointmentType}} is confirmed for {{appointmentTime}}.\n\nManage your booking: {{manageUrl}}",
  smsBody: "CalSync: {{appointmentType}} is confirmed for {{appointmentTime}}. Manage: {{manageUrl}}",
};

const getRuntimeConfig = (): DeliveryConfig => ({
  resendApiKey: process.env.RESEND_API_KEY,
  resendFromEmail: process.env.RESEND_FROM_EMAIL,
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID,
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN,
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER,
});

export function getConfirmationDeliveryPlan(input: Pick<BookingConfirmationInput, "clientPhone" | "smsConsent">, config: DeliveryConfig = getRuntimeConfig()) {
  const email = config.resendApiKey && config.resendFromEmail ? "ready" : "pending_configuration";
  const smsRequested = Boolean(input.smsConsent && input.clientPhone);
  const sms = !smsRequested ? "not_requested" : config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber ? "ready" : "pending_configuration";
  return { email, sms } as const;
}

function formatAppointmentTime(startAt: number) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(startAt));
}

export function renderConfirmationTemplate(template: string, input: Pick<BookingConfirmationInput, "clientName" | "appointmentTypeName" | "startAt" | "manageUrl">) {
  const replacements: Record<string, string> = {
    clientName: input.clientName,
    appointmentType: input.appointmentTypeName,
    appointmentTime: formatAppointmentTime(input.startAt),
    manageUrl: input.manageUrl,
  };
  return template.replace(/{{\s*([a-zA-Z]+)\s*}}/g, (_, key: string) => replacements[key] ?? "");
}

export async function deliverBookingConfirmations(
  input: BookingConfirmationInput,
  updateStatus: (channel: ConfirmationChannel, status: Exclude<ConfirmationDeliveryStatus, "not_requested">, detail: string, sentAt?: number) => Promise<void>,
  config: DeliveryConfig = getRuntimeConfig(),
) {
  const plan = getConfirmationDeliveryPlan(input, config);
  const template = input.template ?? DEFAULT_CONFIRMATION_TEMPLATE;
  const subject = renderConfirmationTemplate(template.emailSubject, input);
  const emailText = renderConfirmationTemplate(template.emailBody, input);
  const smsText = renderConfirmationTemplate(template.smsBody, input);
  const results: { email: ConfirmationDeliveryStatus; sms: ConfirmationDeliveryStatus } = {
    email: plan.email === "ready" ? "failed" : "pending_configuration",
    sms: plan.sms === "ready" ? "failed" : plan.sms,
  };

  if (plan.email === "ready") {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${config.resendApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: config.resendFromEmail, to: [input.clientEmail], subject, text: emailText }),
      });
      if (!response.ok) throw new Error(`Resend returned ${response.status}`);
      results.email = "sent";
      await updateStatus("email", "sent", "Email confirmation sent.", Date.now());
    } catch {
      results.email = "failed";
      await updateStatus("email", "failed", "Email confirmation could not be delivered.");
    }
  }

  if (plan.sms === "ready" && input.clientPhone) {
    try {
      const credentials = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString("base64");
      const body = new URLSearchParams({ To: input.clientPhone, From: config.twilioFromNumber!, Body: smsText });
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}/Messages.json`, {
        method: "POST",
        headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      if (!response.ok) throw new Error(`Twilio returned ${response.status}`);
      results.sms = "sent";
      await updateStatus("sms", "sent", "SMS confirmation sent.", Date.now());
    } catch {
      results.sms = "failed";
      await updateStatus("sms", "failed", "SMS confirmation could not be delivered.");
    }
  }

  return results;
}
