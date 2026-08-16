import webpush from "web-push";

type PushConfig = {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
};

export type PushSubscriptionRecord = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushNotificationPayload = {
  title: string;
  body: string;
  url?: string;
};

const getRuntimeConfig = (): PushConfig => ({
  publicKey: process.env.VAPID_PUBLIC_KEY,
  privateKey: process.env.VAPID_PRIVATE_KEY,
  subject: process.env.VAPID_SUBJECT,
});

export function getPushDeliveryPlan(config: PushConfig = getRuntimeConfig()) {
  const configured = Boolean(config.publicKey && config.privateKey && config.subject);
  return {
    configured,
    publicKey: configured ? config.publicKey! : null,
    message: configured
      ? "Browser push delivery is ready."
      : "Browser push is pending VAPID configuration. Add VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT to activate delivery.",
  } as const;
}

export function buildPushPayload(input: PushNotificationPayload) {
  return JSON.stringify({
    title: input.title.slice(0, 120),
    body: input.body.slice(0, 240),
    url: input.url || "/",
  });
}

function isExpiredOrGone(error: unknown) {
  const statusCode = typeof error === "object" && error && "statusCode" in error
    ? Number((error as { statusCode?: number }).statusCode)
    : undefined;
  return statusCode === 404 || statusCode === 410;
}

export async function deliverBrowserPushNotifications(
  subscriptions: PushSubscriptionRecord[],
  payload: PushNotificationPayload,
  config: PushConfig = getRuntimeConfig(),
) {
  const plan = getPushDeliveryPlan(config);
  if (!plan.configured || subscriptions.length === 0) {
    return { status: plan.configured ? "no_subscriptions" : "pending_configuration", delivered: 0, expiredEndpoints: [] as string[] } as const;
  }

  webpush.setVapidDetails(config.subject!, config.publicKey!, config.privateKey!);
  const serializedPayload = buildPushPayload(payload);
  const deliveries = await Promise.allSettled(subscriptions.map(async (subscription) => {
    await webpush.sendNotification({
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    }, serializedPayload, { TTL: 60 * 60 });
    return subscription.endpoint;
  }));

  const expiredEndpoints: string[] = [];
  let delivered = 0;
  deliveries.forEach((delivery, index) => {
    if (delivery.status === "fulfilled") delivered += 1;
    if (delivery.status === "rejected" && isExpiredOrGone(delivery.reason)) expiredEndpoints.push(subscriptions[index]!.endpoint);
  });
  return { status: "sent", delivered, expiredEndpoints } as const;
}
