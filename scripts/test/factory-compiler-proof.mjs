/** Optional two-compiler proof for server/tests/factory-protection.py, using the files read from the local API. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";
import ts from "typescript";

const [input] = process.argv.slice(2);
const { id, source, item, type, original } = JSON.parse(await fs.readFile(input, "utf8"));
const tree = ts.createSourceFile("index.ts", original, ts.ScriptTarget.Latest, true);
const calls = [];
function visit(node, insideRegister = false) {
  if (ts.isFunctionDeclaration(node)) insideRegister = node.name?.text === "register" &&
    node.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword);
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "registerSoundModule") {
    const literal = node.arguments[0];
    assert.ok(insideRegister && node.expression.expression.getText(tree) === "api" && ts.isStringLiteral(literal));
    assert.equal(literal.text, item.type);
    calls.push([literal.getStart(tree) + 1, literal.end - 1]);
  }
  ts.forEachChild(node, child => visit(child, insideRegister));
}
visit(tree);
assert.equal(calls.length, 1);
const [[start, end]] = calls;
assert.equal(source, original.slice(0, start) + type + original.slice(end));

const vite = await createServer({configFile:false,cacheDir:path.join(path.dirname(input),".vite"), root:path.resolve(import.meta.dirname, "../.."),
  server:{middlewareMode:true, hmr:false},appType:"custom"});
try {
  const { transpilePlugin } = await vite.ssrLoadModule("/editor/src/lib/plugins/compile.ts");
  const { bundlePlugin } = await vite.ssrLoadModule("/scripts/src/build/plugins.ts");
  const entry = path.join(path.dirname(input), "index.ts");
  await fs.writeFile(entry, source);
  const editor = await transpilePlugin(source, id);
  assert.ok("code" in editor);
  const build = await bundlePlugin(id, entry);
  const hashes = {};
  for (const [compiler, code] of Object.entries({editor:editor.code, build})) {
    assert.ok(code);
    const registry = new Map();
    function install(name, spec, factory) {
      assert.ok(!registry.has(name)); assert.equal(typeof factory, "function");
      registry.set(name,spec);
    }
    const baseline = await transpilePlugin(original,item.id);
    (await import("data:text/javascript;base64,"+Buffer.from(baseline.code).toString("base64"))).register({registerSoundModule:install});
    (await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"))).register({registerSoundModule:install});
    assert.deepEqual([...registry.keys()], [item.type,type]);
    assert.deepEqual(registry.get(type),item.spec);
    hashes[compiler] = createHash("sha256").update(code).digest("hex");
  }
  console.log(JSON.stringify(hashes));
} finally { await vite.close(); }
