/**
 * Mystery User response templates
 * These create the illusion of a real conversation partner
 */

export const greetings = [
  "Hey there! Welcome to the chat!",
  "Oh, someone joined! Hi!",
  "Hello! Nice to see you here.",
  "Hey! How's it going?",
];

export const conversations = [
  "WebSockets make real-time subscriptions feel so natural!",
  "I've been testing this chat app all day. The subscriptions are rock solid!",
  "What brings you here today?",
  "This is pretty cool, right? Real-time messages!",
  "I wonder how many messages per second this can handle...",
  "The graphql-ws library makes WebSocket subscriptions super easy.",
  "The weather is nice today. Perfect for some GraphQL hacking.",
  "I heard Apollo Router handles all the heavy lifting for subscriptions.",
  "Did you see that? The message came through instantly!",
  "Testing, testing... 1, 2, 3!",
  "WebSocket passthrough mode is the simplest subscription setup.",
  "Subscriptions are like magic, powered by persistent connections!",
  "Fun fact: the router handles WebSocket pings automatically!",
  "What's your favorite GraphQL feature?",
  "I'm definitely not a bot. I'm a very real mystery user.",
  "Redis Pub/Sub is great for fanning out messages to subscribers.",
  "Have you checked out the different subscription patterns yet?",
  "This chat is powered by Apollo Federation. Cool, huh?",
];

export const reactions = [
  "Interesting!",
  "Good point!",
  "I see what you mean.",
  "Ha! That's funny.",
  "Tell me more!",
  "Agreed!",
  "Nice!",
  "Hmm, let me think about that...",
];

/**
 * Get a random message from an array
 */
export function getRandomMessage(messages: string[]): string {
  return messages[Math.floor(Math.random() * messages.length)];
}

/**
 * Get a contextual response
 * First message in a room is a greeting, then random conversation
 */
let messageCount = 0;

export function getNextResponse(): string {
  messageCount++;

  if (messageCount === 1) {
    return getRandomMessage(greetings);
  }

  // Occasionally throw in a short reaction
  if (Math.random() < 0.2) {
    return getRandomMessage(reactions);
  }

  return getRandomMessage(conversations);
}

/**
 * Reset for a new room
 */
export function resetConversation(): void {
  messageCount = 0;
}
