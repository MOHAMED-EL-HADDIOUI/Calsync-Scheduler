import { describe, expect, it } from "vitest";
import { getConfirmationDeliveryPlan, renderConfirmationTemplate } from "./confirmationDelivery";
import { getDefaultNotificationTemplate, getNotificationTemplate, validateTemplatePlaceholders } from "./db";

describe("booking confirmation delivery plan", () => {
  it("keeps both channels pending until provider configuration is available", () => {
    expect(getConfirmationDeliveryPlan({ clientPhone: "+14155550123", smsConsent: true }, {})).toEqual({
      email: "pending_configuration",
      sms: "pending_configuration",
    });
  });

  it("does not request SMS without explicit consent even when Twilio is configured", () => {
    expect(getConfirmationDeliveryPlan({ clientPhone: "+14155550123", smsConsent: false }, {
      resendApiKey: "resend-key",
      resendFromEmail: "bookings@example.com",
      twilioAccountSid: "sid",
      twilioAuthToken: "token",
      twilioFromNumber: "+14155550100",
    })).toEqual({ email: "ready", sms: "not_requested" });
  });

  it("only accepts documented management placeholders and neutralizes unsupported tokens at render time", () => {
    expect(() => validateTemplatePlaceholders({
      emailSubject: "Confirmed: {{appointmentType}}",
      emailBody: "Hi {{clientName}}, manage here: {{manageUrl}}",
      smsBody: "Manage here: {{manageUrl}}",
    })).not.toThrow();
    expect(() => validateTemplatePlaceholders({
      emailSubject: "Confirmed: {{ownerSecret}}",
      emailBody: "Hi {{clientName}}, manage here: {{manageUrl}}",
      smsBody: "Manage here: {{manageUrl}}",
    })).toThrow("Unsupported template placeholder");
    expect(renderConfirmationTemplate("Manage {{manageUrl}} {{ownerSecret}}", {
      clientName: "Avery", appointmentTypeName: "Consultation", startAt: 1_786_000_000_000, manageUrl: "https://calsync.example/manage/token",
    })).toBe("Manage https://calsync.example/manage/token ");
  });

  it("returns the documented default template before an owner saves custom copy", () => {
    expect(getDefaultNotificationTemplate()).toMatchObject({
      isDefault: true,
      emailSubject: "Confirmed: {{appointmentType}} on {{appointmentTime}}",
      emailBody: expect.stringContaining("{{manageUrl}}"),
      smsBody: expect.stringContaining("{{manageUrl}}"),
    });
  });

  it("uses the documented default through the actual lookup fallback when no database template exists", async () => {
    await expect(getNotificationTemplate(1, null)).resolves.toMatchObject({
      isDefault: true,
      emailBody: expect.stringContaining("{{manageUrl}}"),
      smsBody: expect.stringContaining("{{manageUrl}}"),
    });
  });

  it("uses the documented default when the database has no saved owner template row", async () => {
    const emptyTemplateDatabase = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    };
    await expect(getNotificationTemplate(1, emptyTemplateDatabase as never)).resolves.toMatchObject({
      isDefault: true,
      emailSubject: "Confirmed: {{appointmentType}} on {{appointmentTime}}",
      emailBody: expect.stringContaining("{{manageUrl}}"),
      smsBody: expect.stringContaining("{{manageUrl}}"),
    });
  });
});
