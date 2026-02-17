import { spawn, ChildProcess } from "child_process";
import { EventEmitter } from "events";
import { findBinary } from "./binary.js";

export interface ScuteOptions {
  /** Local port to expose */
  port: number;
  /** Relay server address (default: freehold.lit.app:9999) */
  relay?: string;
  /** Local bind address for QUIC (default: 0.0.0.0:0) */
  bind?: string;
  /** Auto-discover neighbor relays (default: true) */
  discover?: boolean;
  /** ACME cert cache directory */
  acmeCache?: string;
}

export interface ScuteEvent {
  type: string;
  [key: string]: unknown;
}

export class FreeholdNode extends EventEmitter {
  /** The public HTTPS URL assigned by the relay */
  url: string | null = null;
  /** The subdomain component */
  subdomain: string | null = null;

  /** @internal */
  _close: (() => Promise<void>) | null = null;

  /** Close the connection and stop the service */
  async close(): Promise<void> {
    if (this._close) {
      await this._close();
    }
  }
}

/**
 * Expose a local port to the internet via freehold.
 *
 * When the relay assigns a subdomain, three DNS names are created:
 *
 * | FQDN | A record | Purpose |
 * |------|----------|---------|
 * | `{hash}.freehold.lit.app` | relay IP | Primary — browsers race relay + direct via SVCB |
 * | `{hash}.relay.freehold.lit.app` | relay IP | Guaranteed relay path (always works) |
 * | `{hash}.home.freehold.lit.app` | **server's real IP** | Direct path (bypasses relay) |
 *
 * The `.home` A record contains the server's actual public IP address, learned
 * from the UDP registration source address. SVCB-aware browsers automatically
 * race both paths on the primary domain.
 *
 * ```js
 * import { scute } from 'scute'
 *
 * const node = await scute({ port: 3000 })
 * console.log(node.url) // https://abc123.freehold.lit.app
 * ```
 */
export function scute(options: ScuteOptions): Promise<FreeholdNode> {
  const binaryPath = findBinary();

  const config = {
    port: options.port,
    relay: options.relay,
    bind: options.bind,
    discover: options.discover,
    acme_cache: options.acmeCache,
  };

  return new Promise((resolve, reject) => {
    const node = new FreeholdNode();

    let child: ChildProcess;
    let settled = false;
    let buffer = "";

    try {
      child = spawn(binaryPath, [JSON.stringify(config)], {
        stdio: ["pipe", "pipe", "inherit"],
      });
    } catch (err) {
      reject(new Error(`Failed to spawn scute-service: ${err}`));
      return;
    }

    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event: ScuteEvent = JSON.parse(line);

          if (event.type === "ready") {
            node.url = event.url as string;
            node.subdomain = event.subdomain as string;
            if (!settled) {
              settled = true;
              resolve(node);
            }
            node.emit("ready", { url: node.url, subdomain: node.subdomain });
          } else if (event.type === "error") {
            node.emit("error", new Error(event.message as string));
          } else {
            node.emit(event.type, event);
          }
        } catch {
          // Ignore malformed JSON
        }
      }
    });

    child.on("error", (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
      node.emit("error", err);
    });

    child.on("close", (code: number | null) => {
      if (!settled) {
        settled = true;
        resolve(node);
      }
      node.emit("close", code);
    });

    node._close = async () => {
      if (child.stdin!.writable) {
        child.stdin!.write('{"cmd":"stop"}\n');
      }
      await new Promise<void>((res) => {
        const timeout = setTimeout(() => {
          child.kill("SIGTERM");
          res();
        }, 3000);
        child.on("close", () => {
          clearTimeout(timeout);
          res();
        });
      });
    };

    // Auto-resolve after 30s if relay is slow
    setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(node);
      }
    }, 30_000);
  });
}
