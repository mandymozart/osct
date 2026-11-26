import { isObject } from "../guards/primitives";
import type { InterfaceItem } from "./sound";

function addNumericInputs(result: Record<string, InterfaceItem>, plugins: unknown, kind: string, type: unknown, prefix: string, values: unknown) {
  if (typeof type !== "string" || !Array.isArray(plugins)) return;
  for (const plugin of plugins) {
    const registrations = isObject(plugin) && isObject(plugin.registered) && plugin.registered[kind];
    const spec = isObject(registrations) && registrations[type];
    if (!isObject(spec) || !isObject(spec.params)) continue;
    for (const [key, param] of Object.entries(spec.params)) {
      if (!isObject(param) || param.kind !== "number" || typeof param.min !== "number" ||
          typeof param.max !== "number" || typeof param.default !== "number") continue;
      const current = isObject(values) && values[key];
      result[prefix + key] = {
        signal: "control", min: param.min, max: param.max, integer: param.integer === true,
        default: typeof current === "number" ? current : param.default
      };
    }
  }
}

/** Numeric settings declared by a node's plugin parts, keyed like its Logic parameter ports. */
export function numericPluginInputs(node: unknown, plugins: unknown): Record<string, InterfaceItem> {
  const result: Record<string, InterfaceItem> = Object.create(null);
  if (!isObject(node)) return result;
  addNumericInputs(result, plugins, "nodeTypes", node.type, "", node.params);
  if (Array.isArray(node.components)) for (const component of node.components) {
    if (isObject(component)) addNumericInputs(result, plugins, "components", component.type, component.type + ".", component);
  }
  if (isObject(node.material)) {
    addNumericInputs(result, plugins, "materials", node.material.type, node.material.type + ".", node.material.params);
  }
  return result;
}

/** Reordering different pass types keeps their addresses stable. */
export function numericPassInputs(passes: unknown, plugins: unknown) {
  const bindings = new Map<string, { index: number; type: string; items: Record<string, InterfaceItem> }>();
  if (!Array.isArray(passes)) return bindings;
  const counts = new Map<string, number>();
  passes.forEach((pass, index) => {
    if (!isObject(pass) || typeof pass.type !== "string") return;
    const ordinal = counts.get(pass.type) ?? 0;
    counts.set(pass.type, ordinal + 1);
    const items: Record<string, InterfaceItem> = Object.create(null);
    addNumericInputs(items, plugins, "passes", pass.type, "", pass);
    if (Object.keys(items).length) bindings.set(`pass:${pass.type}:${ordinal}@params`, { index, type: pass.type, items });
  });
  return bindings;
}
