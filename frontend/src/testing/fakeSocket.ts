import { SocketState, type WebSocketLike } from "@/modules/roomConnection";

/**
 * Browser WebSocket boundary fake shared by connection and room-session
 * tests. Tests drive lifecycle events explicitly and inspect sent/close
 * behavior without replacing any application-owned collaborators.
 */
export class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  /** Mirrors the browser's CONNECTING (0) / OPEN (1) / CLOSING (2) / CLOSED (3). */
  readyState: number = SocketState.CONNECTING;
  /** Frames actually delivered: only those sent while the socket was open. */
  sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  constructor(readonly url: URL) {
    FakeSocket.instances.push(this);
  }

  send(data: string) {
    // Like a browser: sending while connecting throws, and a closing or
    // closed socket silently discards the frame.
    if (this.readyState === SocketState.CONNECTING) {
      throw new DOMException("Still in CONNECTING state.", "InvalidStateError");
    }
    if (this.readyState === SocketState.OPEN) this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    if (this.readyState < SocketState.CLOSING) this.readyState = SocketState.CLOSING;
  }

  emitOpen() {
    this.readyState = SocketState.OPEN;
    this.onopen?.();
  }

  emitMessage(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  emitClose(code: number, reason = "") {
    this.readyState = SocketState.CLOSED;
    this.onclose?.({ code, reason });
  }
}
