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
 * Registration request from subgraph
 */
export interface RegisterRequest {
  subscriptionId: string;
  callbackUrl: string;
  verifier: string;
  roomId: string;
  after?: string;  // Optional cursor for resumption
}

/**
 * Subscription entry - stored in Redis and held in memory
 * Runtime-only fields (not persisted): heartbeatTimer, eventQueue, isDelivering
 */
export interface SubscriptionEntry {
  subscriptionId: string;
  callbackUrl: string;
  verifier: string;
  roomId: string;
  failureCount: number;
  // Runtime-only fields
  heartbeatTimer?: NodeJS.Timeout | null;
  eventQueue?: ChatMessage[];
  isDelivering?: boolean;
}

/**
 * Base fields for all callback messages to the router
 */
interface CallbackMessageBase {
  kind: 'subscription';
  id: string;
  verifier: string;
}

/**
 * Check message - sent as heartbeat to verify subscription is still active
 */
export interface CheckCallbackMessage extends CallbackMessageBase {
  action: 'check';
}

/**
 * Next message - delivers subscription data to the router
 */
export interface NextCallbackMessage extends CallbackMessageBase {
  action: 'next';
  payload: {
    data: Record<string, unknown>;
  };
}

/**
 * Complete message - signals subscription has ended
 */
export interface CompleteCallbackMessage extends CallbackMessageBase {
  action: 'complete';
  errors?: Array<{ message: string }>;
}

export type CallbackMessage = CheckCallbackMessage | NextCallbackMessage | CompleteCallbackMessage;
