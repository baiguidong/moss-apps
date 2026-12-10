import { expect, it } from "bun:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

it("keeps the WASM SDK's worker initializer out of the initial WebUI page", async () => {
  const result = await build({
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    logLevel: "silent",
    build: { write: false, minify: false, reportCompressedSize: false },
  });
  if ("on" in result) throw new Error("Expected a completed UI build");
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap(output => output.output).filter(file => file.type === "chunk");
  const entry = chunks.find(chunk => chunk.isEntry);
  if (!entry) throw new Error("Missing OpenIM UI entry");
  const initial = new Set([entry]);
  for (const chunk of initial) {
    for (const id of Object.keys(chunk.modules)) {
      expect(id.replaceAll("\\", "/")).not.toContain("/@openim/wasm-client-sdk/");
    }
    for (const imported of chunks.filter(item => chunk.imports.includes(item.fileName))) initial.add(imported);
  }
}, 30_000);
