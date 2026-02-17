import { createServer } from "http";
import { readFileSync } from "fs";
import { scute } from "scute";

// Simple HTTP server
const server = createServer((req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(readFileSync(new URL("public/index.html", import.meta.url)));
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: "Hello from scute!", time: new Date().toISOString() }));
  }
});

const PORT = 3000;
server.listen(PORT, async () => {
  console.log(`HTTP server listening on http://localhost:${PORT}`);

  // Expose to internet via freehold
  const node = await scute({ port: PORT });

  node.on("ready", ({ url }) => {
    console.log(`\nPublic URL: ${url}`);
    console.log("Open this URL in Chrome 130+ to connect via QUIC/H3");
  });

  node.on("error", (err) => {
    console.error("scute error:", err.message);
  });
});
