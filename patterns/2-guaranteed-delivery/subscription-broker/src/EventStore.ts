import Database from 'better-sqlite3';
import type { ChatMessage } from './types.js';

/**
 * SQLite-based event store for guaranteed delivery.
 *
 * Stores all events with auto-incrementing cursor IDs, enabling:
 * - Event persistence across broker restarts
 * - Cursor-based resumption for reconnecting clients
 * - Historical event access for debugging
 */
export class EventStore {
  private db: Database.Database;

  constructor(dbPath: string = './events.db') {
    this.db = new Database(dbPath);
    this.initialize();
  }

  /**
   * Initialize the database schema.
   */
  private initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        cursor INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        content TEXT NOT NULL,
        author TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_events_room_id ON events(room_id);
      CREATE INDEX IF NOT EXISTS idx_events_room_cursor ON events(room_id, cursor);
    `);

    console.log('[event-store] Database initialized');
  }

  /**
   * Store an event and return it with its assigned cursor.
   */
  store(message: ChatMessage): ChatMessage & { cursor: string } {
    const insertEvent = this.db.prepare(`
      INSERT INTO events (id, room_id, content, author, timestamp)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = insertEvent.run(
      message.id,
      message.roomId,
      message.content,
      message.author,
      message.timestamp
    );

    const cursor = String(result.lastInsertRowid);
    console.log(`[event-store] Stored event ${message.id} with cursor ${cursor}`);

    return { ...message, cursor };
  }

  /**
   * Get events for a room after a specific cursor.
   * Used for backfilling missed events on reconnection.
   */
  getEventsAfter(roomId: string, afterCursor: string, limit: number = 1000): Array<ChatMessage & { cursor: string }> {
    const selectEventsAfterCursor = this.db.prepare(`
      SELECT cursor, id, room_id as roomId, content, author, timestamp
      FROM events
      WHERE room_id = ? AND cursor > ?
      ORDER BY cursor ASC
      LIMIT ?
    `);

    const rows = selectEventsAfterCursor.all(roomId, Number(afterCursor), limit) as Array<{
      cursor: number;
      id: string;
      roomId: string;
      content: string;
      author: string;
      timestamp: string;
    }>;

    return rows.map(row => ({
      id: row.id,
      roomId: row.roomId,
      content: row.content,
      author: row.author,
      timestamp: row.timestamp,
      cursor: String(row.cursor),
    }));
  }

  /**
   * Get recent events for a room (for debugging/inspection).
   */
  getRecentEvents(roomId?: string, limit: number = 100): Array<ChatMessage & { cursor: string }> {
    let rows;

    if (roomId) {
      const selectByRoom = this.db.prepare(`
        SELECT cursor, id, room_id as roomId, content, author, timestamp
        FROM events
        WHERE room_id = ?
        ORDER BY cursor DESC
        LIMIT ?
      `);
      rows = selectByRoom.all(roomId, limit);
    } else {
      const selectAll = this.db.prepare(`
        SELECT cursor, id, room_id as roomId, content, author, timestamp
        FROM events
        ORDER BY cursor DESC
        LIMIT ?
      `);
      rows = selectAll.all(limit);
    }

    return (rows as Array<{
      cursor: number;
      id: string;
      roomId: string;
      content: string;
      author: string;
      timestamp: string;
    }>).map(row => ({
      id: row.id,
      roomId: row.roomId,
      content: row.content,
      author: row.author,
      timestamp: row.timestamp,
      cursor: String(row.cursor),
    }));
  }

  /**
   * Get total event count (for monitoring).
   */
  getEventCount(): number {
    const countEvents = this.db.prepare('SELECT COUNT(*) as count FROM events');
    const row = countEvents.get() as { count: number };
    return row.count;
  }

  /**
   * Delete events older than the specified hours (for cleanup).
   */
  deleteOldEvents(retentionHours: number = 24): number {
    const deleteExpiredEvents = this.db.prepare(`
      DELETE FROM events
      WHERE created_at < datetime('now', '-' || ? || ' hours')
    `);
    const result = deleteExpiredEvents.run(retentionHours);

    if (result.changes > 0) {
      console.log(`[event-store] Deleted ${result.changes} old events`);
    }

    return result.changes;
  }

  /**
   * Close the database connection.
   */
  close(): void {
    this.db.close();
    console.log('[event-store] Database closed');
  }
}
