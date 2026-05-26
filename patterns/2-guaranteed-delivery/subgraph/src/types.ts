/**
 * Chat message
 */
export interface ChatMessage {
  id: string;
  roomId: string;
  content: string;
  author: string;
  timestamp: string;
}

/**
 * Subscription callback info from router's extensions.subscription
 * This is what the router sends when initiating a subscription.
 */
export interface CallbackInfo {
  callbackUrl: string;
  subscriptionId: string;
  verifier: string;
  heartbeatIntervalMs?: number;
}

/**
 * GraphQL context passed to resolvers
 */
export interface GraphQLContext {
  callbackInfo?: CallbackInfo;
}
