/**
 * Metadata stored in Redis for each active subscription
 */
export interface SubscriptionMetadata {
  subscriptionId: string;
  callbackUrl: string;
  roomId: string;
  query: string;
  variables: Record<string, unknown>;
  createdAt: number;
  lastDeliveredCursor?: string;
}

/**
 * Chat message structure
 */
export interface ChatMessage {
  id: string;
  cursor: string;
  roomId: string;
  content: string;
  author: string;
  timestamp: string;
}

/**
 * Heartbeat registration request
 */
export interface HeartbeatRegistration {
  subscriptionId: string;
  callbackUrl: string;
  intervalMs?: number;
}

/**
 * Callback payload sent to the router
 * See: https://www.apollographql.com/docs/router/executing-operations/subscription-callback-protocol
 */
export interface CallbackPayload {
  kind: 'subscription';
  action: 'check' | 'next' | 'complete';
  id: string;
  verifier: string;
  payload?: {
    data?: Record<string, unknown>;
    errors?: Array<{ message: string }>;
  };
}

/**
 * Subscription callback protocol actions
 */
export type CallbackAction = 'check' | 'next' | 'complete';
