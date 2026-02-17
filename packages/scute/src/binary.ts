import { existsSync } from "fs";
import { join } from "path";
import { createRequire } from "module";

const PLATFORM_PACKAGES: Record<string, string> = {
  "linux-x64": "@scute/linux-x64",
  "linux-arm64": "@scute/linux-arm64",
  "linux-riscv64": "@scute/linux-riscv64",
  "darwin-x64": "@scute/darwin-x64",
  "darwin-arm64": "@scute/darwin-arm64",
  "win32-x64": "@scute/win32-x64",
  "win32-arm64": "@scute/win32-arm64",
};

function getBinaryName(): string {
  return process.platform === "win32" ? "scute-service.exe" : "scute-service";
}

/**
 * Find the scute-service binary for the current platform.
 *
 * Resolution order:
 * 1. SCUTE_BINARY_PATH env var (for development)
 * 2. Platform-specific optionalDependency package (@scute/<platform>-<arch>)
 * 3. Local bin/ directory (for bundled distributions)
 */
export function findBinary(): string {
  // 1. Env override
  const envPath = process.env.SCUTE_BINARY_PATH;
  if (envPath) {
    if (!existsSync(envPath)) {
      throw new Error(`SCUTE_BINARY_PATH points to missing file: ${envPath}`);
    }
    return envPath;
  }

  // 2. Platform package
  const key = `${process.platform}-${process.arch}`;
  const pkgName = PLATFORM_PACKAGES[key];
  if (pkgName) {
    try {
      const require = createRequire(import.meta.url);
      const pkgPath = require.resolve(`${pkgName}/bin/${getBinaryName()}`);
      if (existsSync(pkgPath)) {
        return pkgPath;
      }
    } catch {
      // Package not installed, fall through
    }
  }

  // 3. Local bin/ directory
  const localBin = join(
    new URL(".", import.meta.url).pathname,
    "..",
    "..",
    "bin",
    getBinaryName()
  );
  if (existsSync(localBin)) {
    return localBin;
  }

  throw new Error(
    `No scute-service binary found for ${key}. ` +
      `Install the platform package: npm install ${pkgName || "@scute/<platform>"}`
  );
}
