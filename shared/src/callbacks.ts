import type { CallbackPayload, CallbackAction, ChatMessage } from './types.js';

/**
 * Send a callback to the router
 * Returns true if the router acknowledged (2xx response)
 */
export async function sendCallback(
  callbackUrl: string,
  payload: CallbackPayload
): Promise<boolean> {
  try {
    const response = await fetch(callbackUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      return true;
    }

    // 400-level errors mean subscription is dead
    if (response.status >= 400 && response.status < 500) {
      console.log(`Subscription ${payload.id} is dead (${response.status})`);
      return false;
    }

    // 500-level errors are retryable
    console.error(`Callback failed with ${response.status}: ${await response.text()}`);
    return false;
  } catch (error) {
    console.error('Callback request failed:', error);
    return false;
  }
}

/**
 * Send a heartbeat check to the router
 * Returns true if subscription is still alive
 */
export async function sendHeartbeat(
  callbackUrl: string,
  subscriptionId: string,
  verifier: string
): Promise<boolean> {
  const payload: CallbackPayload = {
    kind: 'subscription',
    action: 'check',
    id: subscriptionId,
    verifier,
  };

  return sendCallback(callbackUrl, payload);
}

/**
 * Send a subscription event (next) to the router
 */
export async function sendEvent(
  callbackUrl: string,
  subscriptionId: string,
  verifier: string,
  data: { messageReceived: ChatMessage }
): Promise<boolean> {
  const payload: CallbackPayload = {
    kind: 'subscription',
    action: 'next',
    id: subscriptionId,
    verifier,
    payload: { data },
  };

  return sendCallback(callbackUrl, payload);
}

/**
 * Send subscription complete to the router
 */
export async function sendComplete(
  callbackUrl: string,
  subscriptionId: string,
  verifier: string
): Promise<boolean> {
  const payload: CallbackPayload = {
    kind: 'subscription',
    action: 'complete',
    id: subscriptionId,
    verifier,
  };

  return sendCallback(callbackUrl, payload);
}

/**
 * Build the callback payload structure
 */
export function buildCallbackPayload(
  action: CallbackAction,
  subscriptionId: string,
  verifier: string,
  data?: Record<string, unknown>
): CallbackPayload {
  const payload: CallbackPayload = {
    kind: 'subscription',
    action,
    id: subscriptionId,
    verifier,
  };

  if (data && action === 'next') {
    payload.payload = { data };
  }

  return payload;
}
