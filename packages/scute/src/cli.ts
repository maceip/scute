#!/usr/bin/env node

import { scute, ScuteOptions } from "./node.js";

function printUsage(): void {
  console.log(`
scute - expose a local port to the internet via freehold

Usage:
  npx scute <port>
  npx scute --port <port> [options]

Options:
  --port <port>        Local port to expose
  --relay <addr>       Relay server (default: freehold.lit.app:9999)
  --bind <addr>        Local QUIC bind address (default: 0.0.0.0:0)
  --no-discover        Disable neighbor relay discovery
  --acme-cache <dir>   ACME certificate cache directory

Examples:
  npx scute 3000
  npx scute --port 8080 --relay my-relay.example.com:9999
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    printUsage();
    process.exit(args.length === 0 ? 1 : 0);
  }

  const options: ScuteOptions = { port: 0 };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--port" && args[i + 1]) {
      options.port = parseInt(args[++i], 10);
    } else if (arg === "--relay" && args[i + 1]) {
      options.relay = args[++i];
    } else if (arg === "--bind" && args[i + 1]) {
      options.bind = args[++i];
    } else if (arg === "--no-discover") {
      options.discover = false;
    } else if (arg === "--acme-cache" && args[i + 1]) {
      options.acmeCache = args[++i];
    } else if (!arg.startsWith("-") && options.port === 0) {
      options.port = parseInt(arg, 10);
    }
  }

  if (!options.port || isNaN(options.port)) {
    console.error("Error: port is required");
    printUsage();
    process.exit(1);
  }

  console.log(`scute: exposing localhost:${options.port}...`);

  const node = await scute(options);

  node.on("relay_state", (e: { addr: string; state: string }) => {
    if (e.state === "Connected") {
      console.log(`  \u2713 Connected to relay ${e.addr}`);
    }
  });

  node.on("ready", (e: { url: string; subdomain: string }) => {
    console.log(`  \u2713 Subdomain: ${e.subdomain}`);
    console.log(`  \u2192 ${e.url}`);
  });

  node.on("acme_ready", () => {
    console.log(`  \u2713 ACME cert ready`);
  });

  node.on("error", (err: Error) => {
    console.error(`  \u2717 Error: ${err.message || err}`);
  });

  node.on("close", (code: number) => {
    console.log(`\nscute: service exited (code ${code})`);
    process.exit(code || 0);
  });

  // Handle Ctrl+C
  process.on("SIGINT", async () => {
    console.log("\nscute: shutting down...");
    await node.close();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("scute:", err.message || err);
  process.exit(1);
});
