// Minimal draft-07 subset checker (no validator dependency in this repo): type, required, properties, items, maxItems, enum, const, if/then/else, oneOf, minLength, maxLength, additionalProperties:false.
const kindOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : Number.isInteger(v) ? "integer" : typeof v);

export function violations(schema, value, path = "$") {
  const kind = kindOf(value);
  const types = [].concat(schema.type ?? []);
  if (types.length && !types.some((t) => t === kind || (t === "number" && kind === "integer"))) {
    return [`${path}: expected ${types.join("|")}, got ${kind}`];
  }
  const out = [];
  if (kind === "string" && schema.minLength !== undefined && [...value].length < schema.minLength) out.push(`${path}: shorter than ${schema.minLength} characters`);
  if (kind === "string" && schema.maxLength !== undefined && [...value].length > schema.maxLength) out.push(`${path}: longer than ${schema.maxLength} characters`);
  if (schema.enum && !schema.enum.includes(value)) out.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join("|")}`);
  if (kind === "object") {
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in (schema.properties ?? {}))) out.push(`${path}.${key}: additional property is not allowed`);
      }
    }
    for (const key of schema.required ?? []) {
      if (!(key in value)) out.push(`${path}.${key}: required property is missing`);
    }
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in value) out.push(...violations(sub, value[key], `${path}.${key}`));
    }
  }
  if (schema.const !== undefined && JSON.stringify(value) !== JSON.stringify(schema.const)) out.push(`${path}: is not ${JSON.stringify(schema.const)}`);
  if (schema.if !== undefined) {
    const branch = violations(schema.if, value, path).length === 0 ? schema.then : schema.else;
    if (branch !== undefined) out.push(...violations(branch, value, path));
  }
  if (schema.oneOf !== undefined) {
    const each = schema.oneOf.map((sub) => violations(sub, value, path));
    if (each.filter((found) => found.length === 0).length !== 1) out.push(`${path}: matches not exactly one of oneOf: ${each.flat().join("; ")}`);
  }
  if (kind === "array" && schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${path}: more than ${schema.maxItems} items`);
  if (kind === "array" && schema.items) {
    value.forEach((item, i) => out.push(...violations(schema.items, item, `${path}[${i}]`)));
  }
  return out;
}
