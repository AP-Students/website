import Ajv2020 from "ajv/dist/2020";
import chapter from "./mcp-contract/chapter.schema.json";
import test from "./mcp-contract/test.schema.json";
import frq from "./mcp-contract/frq.schema.json";

const schemas: Record<string, object> = {
  chapter, test, frq,
};

export function validateMcpSchema(contentType: string, content: unknown) {
  const schema = schemas[contentType];
  if (!schema) return [{ code: "INVALID_CONTENT_TYPE", severity: "blocking" as const, message: "Unknown MCP content type." }];
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const valid = validate(content);
  if (valid) return [];
  return (validate.errors ?? []).map((error) => ({ code: "SCHEMA_VALIDATION", severity: "blocking" as const, targetPointer: error.instancePath || "/", message: error.message ?? "Schema validation failed." }));
}
