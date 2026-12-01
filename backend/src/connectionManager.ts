import type { ServerWebSocket } from "bun";
import type { WebSocketData } from "@shared/types";

/**
 * Pure socket registry: which member of which room holds which live
 * connection. It knows nothing about message types — deciding who hears
 * what is the RoomBroadcaster's job.
 */
export class ConnectionManager {
  private connections = new Map<string, Map<string, ServerWebSocket<WebSocketData>>>();

  /**
   * Register a new WebSocket connection
   * @param roomId - The room ID the connection belongs to
   * @param username - The username associated with the connection
   * @param ws - The WebSocket connection
   */
  registerConnection(roomId: string, username: string, ws: ServerWebSocket<WebSocketData>): void {
    if (!this.connections.has(roomId)) this.connections.set(roomId, new Map());
    this.connections.get(roomId)?.set(username, ws);
  }

  /**
   * Remove a WebSocket connection — only if `ws` is the one registered.
   * A late close from a socket the member has since replaced must not
   * unregister their current one.
   * @param roomId - The room ID the connection belongs to
   * @param username - The username associated with the connection
   * @param ws - The socket expected to be registered for that name
   * @returns True if the connection was removed, false otherwise
   */
  removeConnection(roomId: string, username: string, ws: ServerWebSocket<WebSocketData>): boolean {
    const roomConnections = this.connections.get(roomId);
    if (roomConnections?.get(username) !== ws) return false;

    roomConnections.delete(username);

    // Clean up empty room maps
    if (roomConnections.size === 0) this.connections.delete(roomId);
    return true;
  }

  /**
   * Get a WebSocket connection
   * @param roomId - The room ID the connection belongs to
   * @param username - The username associated with the connection
   * @returns The WebSocket connection or undefined if not found
   */
  getConnection(roomId: string, username: string): ServerWebSocket<WebSocketData> | undefined {
    return this.connections.get(roomId)?.get(username);
  }

  /**
   * The session id of a member's live socket
   * @param roomId - The room ID
   * @param username - The username
   * @returns The session id, or undefined when not connected or the socket carried none
   */
  sessionOf(roomId: string, username: string): string | undefined {
    return this.getConnection(roomId, username)?.data.session;
  }

  /**
   * Close a user's connection and drop it from the registry
   * @param roomId - The room ID the connection belongs to
   * @param username - The username associated with the connection
   * @param reason - The close reason sent with the normal-closure code
   * @returns True if a connection existed and was closed, false otherwise
   */
  closeConnection(roomId: string, username: string, reason: string): boolean {
    const connection = this.getConnection(roomId, username);
    if (!connection) return false;

    // Unregister before closing, so the close callback sees a stale socket.
    this.removeConnection(roomId, username, connection);
    connection.close(1000, reason);
    return true;
  }

  /**
   * Close every socket still registered for a room and drop its entry, so
   * nothing from an ended room lingers into one re-created under the same
   * id. The entry goes first: each close callback then sees a socket that
   * is no longer current.
   * @param roomId - The room ID
   * @param reason - The close reason sent with the normal-closure code
   */
  closeRoom(roomId: string, reason: string): void {
    const sockets = this.forRoom(roomId);
    this.connections.delete(roomId);
    for (const [, ws] of sockets) ws.close(1000, reason);
  }

  /**
   * Every live connection in a room, as [username, socket] pairs. Returned
   * as a snapshot array so a send that closes a socket can't disturb the
   * iteration. Used by the broadcaster to address a message per member.
   * @param roomId - The room ID
   */
  forRoom(roomId: string): Array<[string, ServerWebSocket<WebSocketData>]> {
    return Array.from(this.connections.get(roomId)?.entries() ?? []);
  }

  /** Live sockets across every room — presence, not membership. */
  connectionCount(): number {
    let total = 0;
    for (const room of this.connections.values()) total += room.size;
    return total;
  }

  /**
   * Check if a user is connected to a room
   * @param roomId - The room ID
   * @param username - The username
   * @returns True if the user is connected, false otherwise
   */
  isConnected(roomId: string, username: string): boolean {
    return !!this.getConnection(roomId, username);
  }
}
