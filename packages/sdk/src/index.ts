export const VERSION = "0.1.0"

export { createClient, SeoMeowClient, type SeoMeowClientOptions } from "./client.js"
export { contentToText } from "./content.js"
export { SeoMeowError } from "./errors.js"
export * from "./manifest.js"
export { type GetWithBody, nodeGetWithBody, type RawResponse } from "./transport.js"
export type * from "./types.js"
export { channelBaseUrl, channelSubdomain, postUrl, resolveUrl, SEOMEOW_DOMAIN, tagUrl } from "./url.js"
export {
  DEFAULT_WEBHOOK_TOLERANCE_SEC,
  parseSignatureHeader,
  signWebhookPayload,
  type VerifyWebhookOptions,
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
  type WebhookEvent,
  type WebhookVerifyResult,
} from "./webhook.js"
