import { createReconnect, ReconnectController } from "./reconnect.js";

export interface ConnectOptions {
  /** Auto-reconnect on disconnect (default: true) */
  reconnect?: boolean;
  /** Max reconnect attempts (default: Infinity) */
  maxRetries?: number;
  /** Initial reconnect delay in ms (default: 1000) */
  retryDelay?: number;
}

type EventMap = {
  message: (data: Uint8Array | string) => void;
  datagram: (data: Uint8Array) => void;
  open: () => void;
  close: () => void;
  error: (err: Error) => void;
};

type EventName = keyof EventMap;

export interface ScuteChannel {
  /** Send string or binary data over a bidi stream */
  send(data: string | Uint8Array): void;
  /** Send an unreliable datagram */
  sendDatagram(data: Uint8Array): void;
  /** Register an event listener */
  on<K extends EventName>(event: K, listener: EventMap[K]): void;
  /** Remove an event listener */
  off<K extends EventName>(event: K, listener: EventMap[K]): void;
  /** Close the connection */
  close(): Promise<void>;
  /** Current connection state */
  readonly state: "connecting" | "open" | "closed";
}

/**
 * Connect to a scute/freehold node via WebTransport.
 *
 * The URL should use the primary subdomain (`{hash}.freehold.lit.app`).
 * Freehold creates three DNS names per server:
 *
 * - `{hash}.freehold.lit.app` — A → relay IP, with SVCB records for racing relay + direct
 * - `{hash}.relay.freehold.lit.app` — A → relay IP (guaranteed relay path)
 * - `{hash}.home.freehold.lit.app` — A → **server's real public IP** (direct, bypasses relay)
 *
 * The `.home` A record contains the server's actual public IP, learned from the
 * UDP registration source address. SVCB-aware browsers race both paths automatically.
 *
 * ```js
 * import { connect } from '@scute/transport'
 *
 * const ch = await connect('https://abc123.freehold.lit.app')
 * ch.send('hello')
 * ch.on('message', (data) => console.log(data))
 * ```
 */
export async function connect(
  url: string,
  options: ConnectOptions = {}
): Promise<ScuteChannel> {
  if (typeof WebTransport === "undefined") {
    throw new Error(
      "WebTransport is not available. Requires Chrome 114+ or a compatible browser."
    );
  }

  const {
    reconnect: shouldReconnect = true,
    maxRetries = Infinity,
    retryDelay = 1000,
  } = options;

  const listeners: { [K in EventName]: Set<EventMap[K]> } = {
    message: new Set(),
    datagram: new Set(),
    open: new Set(),
    close: new Set(),
    error: new Set(),
  };

  let transport: WebTransport | null = null;
  let sendStream: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let state: "connecting" | "open" | "closed" = "connecting";
  let reconnectCtrl: ReconnectController | null = null;
  let intentionallyClosed = false;

  function emit<K extends EventName>(event: K, ...args: Parameters<EventMap[K]>) {
    for (const listener of listeners[event]) {
      try {
        (listener as (...a: unknown[]) => void)(...args);
      } catch (e) {
        console.error(`scute: error in ${event} listener:`, e);
      }
    }
  }

  async function setupConnection(): Promise<void> {
    transport = new WebTransport(url);

    try {
      await transport.ready;
    } catch (err) {
      throw new Error(`WebTransport connection failed: ${err}`);
    }

    state = "open";
    emit("open");

    // Open a single bidi stream for message passing
    const bidiStream = await transport.createBidirectionalStream();
    sendStream = bidiStream.writable.getWriter();

    // Read incoming data from the bidi stream
    readStream(bidiStream.readable);

    // Read incoming datagrams
    if (transport.datagrams.readable) {
      readDatagrams(transport.datagrams.readable);
    }

    // Handle connection close
    transport.closed
      .then(() => {
        handleClose();
      })
      .catch((err) => {
        emit("error", err instanceof Error ? err : new Error(String(err)));
        handleClose();
      });
  }

  async function readStream(readable: ReadableStream<Uint8Array>): Promise<void> {
    const reader = readable.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          emit("message", value);
        }
      }
    } catch {
      // Stream closed
    }
  }

  async function readDatagrams(readable: ReadableStream<Uint8Array>): Promise<void> {
    const reader = readable.getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          emit("datagram", value);
        }
      }
    } catch {
      // Datagram stream closed
    }
  }

  function handleClose(): void {
    if (state === "closed") return;
    state = "closed";
    sendStream = null;
    transport = null;
    emit("close");

    if (shouldReconnect && !intentionallyClosed) {
      if (!reconnectCtrl) {
        reconnectCtrl = createReconnect({
          maxRetries,
          baseDelay: retryDelay,
          onReconnect: async () => {
            state = "connecting";
            await setupConnection();
            reconnectCtrl?.reset();
          },
          onFailed: () => {
            emit("error", new Error("Max reconnect attempts reached"));
          },
        });
      }
      reconnectCtrl.schedule();
    }
  }

  // Initial connection
  await setupConnection();

  const channel: ScuteChannel = {
    send(data: string | Uint8Array) {
      if (!sendStream || state !== "open") {
        throw new Error("Channel is not open");
      }
      const bytes =
        typeof data === "string" ? new TextEncoder().encode(data) : data;
      sendStream.write(bytes).catch((err) => {
        emit("error", err instanceof Error ? err : new Error(String(err)));
      });
    },

    sendDatagram(data: Uint8Array) {
      if (!transport || state !== "open") {
        throw new Error("Channel is not open");
      }
      const writer = transport.datagrams.writable.getWriter();
      writer.write(data).catch((err) => {
        emit("error", err instanceof Error ? err : new Error(String(err)));
      });
      writer.releaseLock();
    },

    on<K extends EventName>(event: K, listener: EventMap[K]) {
      listeners[event].add(listener);
    },

    off<K extends EventName>(event: K, listener: EventMap[K]) {
      listeners[event].delete(listener);
    },

    async close() {
      intentionallyClosed = true;
      reconnectCtrl?.cancel();
      if (transport) {
        try {
          transport.close();
        } catch {
          // Already closed
        }
      }
      state = "closed";
    },

    get state() {
      return state;
    },
  };

  return channel;
}
