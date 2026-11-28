import { rmSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const isolation = vi.hoisted(() => {
  const fs = process.getBuiltinModule("node:fs");
  const os = process.getBuiltinModule("node:os");
  const path = process.getBuiltinModule("node:path");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "matterhelm-environment-"));
  const defaultRoot = path.join(profile, process.platform === "win32" ? "matter" : ".matter");
  const malformedConfig = path.join(defaultRoot, "config.json");
  const storage = path.join(profile, "sidecar-storage");
  const redirectedRoot = path.join(storage, "matterjs-config");
  const redirectedConfig = path.join(redirectedRoot, "config.json");
  fs.mkdirSync(defaultRoot, { recursive: true });
  fs.writeFileSync(malformedConfig, "{ malformed matter.js config", "utf8");

  const originalEnvironment = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("MATTER_")) {
      Reflect.deleteProperty(process.env, key);
    }
  }
  process.env.APPDATA = profile;
  process.env.HOME = profile;
  process.env.MATTER_PATH_ROOT = redirectedRoot;
  process.env.MATTER_PATH_CONFIG = redirectedConfig;
  process.env.MATTER_ENDPOINT = "must-not-appear-in-warning";

  return {
    malformedConfig,
    originalEnvironment,
    profile,
    redirectedConfig,
    redirectedRoot,
    storage,
  };
});

import { loadNodeJsEnvironmentForTest, MatterNode } from "./adapter.js";

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
};

async function createNode(): Promise<MatterNode> {
  return MatterNode.create({
    id: "matterhelm-environment-test",
    storageDir: isolation.storage,
    vendorId: 0xfff1,
    productId: 0x8000,
    vendorName: "MatterHelm Tests",
    productName: "MatterHelm Environment Test",
    serialNumber: "environment-test",
    uniqueId: "environment-unique",
    logger,
  });
}

function restoreProcessEnvironment(): void {
  for (const key of Object.keys(process.env)) {
    if (!(key in isolation.originalEnvironment)) {
      Reflect.deleteProperty(process.env, key);
    }
  }
  Object.assign(process.env, isolation.originalEnvironment);
}

beforeAll(() => {
  // Set after the real matter.js import so MATTER_ENDPOINT remains a scalar in
  // its one-time snapshot; the adapter must still apply the documented mode.
  process.env.MATTER_ENDPOINT_VALIDATION = "strict";
});

afterAll(() => {
  restoreProcessEnvironment();
  rmSync(isolation.profile, { recursive: true, force: true });
});

describe("matter.js global environment isolation", { concurrent: false }, () => {
  it("repairs a scalar MATTER_ENDPOINT snapshot and retains validation mode", async () => {
    const node = await createNode();
    try {
      expect(node.endpointValidationMode).toBe("strict");
      expect(logger.warn).toHaveBeenCalledWith(
        { evt: "matter.environment.scalar-roots", roots: ["endpoint"] },
        "discarded invalid scalar matter.js environment roots",
      );
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain("must-not-appear-in-warning");
    } finally {
      await node.close();
    }
  });

  it("creates with the supervisor redirect while the default config is malformed", async () => {
    delete process.env.MATTER_PATH_ROOT;
    delete process.env.MATTER_PATH_CONFIG;
    delete process.env.MATTER_ENDPOINT;
    expect(loadNodeJsEnvironmentForTest).toThrow(
      `Error parsing configuration file ${isolation.malformedConfig}`,
    );

    // The decisive guard is this file's import of the adapter: matter.js read
    // the environment then, with the hoisted supervisor redirect in place, and
    // the import would have thrown on the malformed default config without
    // it. Node creation below confirms the redirected environment still works.
    const node = await createNode();
    await node.close();
  });
});
