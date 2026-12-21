import { writeFile } from "node:fs/promises";
import { z } from "zod";
import { recoveryActions } from "../packages/contracts/recovery";
import { responseFor } from "../packages/contracts/responses";
import { operations } from "../packages/contracts/discovery";
const schemas: Record<string, unknown> = {
  OperationError: {
    type: "object",
    properties: {
      error: { type: "string" },
      fields: {},
      nextAction: { type: "string", enum: recoveryActions },
    },
    required: ["error"],
  },
};
const names = new Map<z.ZodType, string>();
function result(name: string) {
  const type = responseFor(name);
  if (!type) throw new Error("Missing HTTP response type for " + name);
  let key = names.get(type);
  if (!key) {
    key =
      name
        .split("_")
        .map((part) => part[0].toUpperCase() + part.slice(1))
        .join("") + "Response";
    names.set(type, key);
    const { $schema, ...schema } = z.toJSONSchema(type, { target: "draft-2020-12" });
    schemas[key] = schema;
  }
  return { $ref: "#/components/schemas/" + key };
}
const paths = Object.fromEntries(
  operations
    .filter((tool) => tool.scope !== "admin")
    .map((tool) => [
      "/api/v1/" + tool.name,
      {
        post: {
          operationId: tool.name,
          description: tool.description + " Required permission: " + tool.scope + ".",
          security: [{ bearer: [] }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: tool.inputSchema } },
          },
          responses: {
            "200": {
              description: "Operation result",
              content: { "application/json": { schema: result(tool.name) } },
            },
            default: {
              description: "Operation failed",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/OperationError" },
                },
              },
            },
          },
        },
      },
    ]),
);
await writeFile(
  "docs/openapi.json",
  JSON.stringify(
    {
      openapi: "3.1.0",
      info: { title: "LoroPost", version: "0.1.0" },
      paths,
      components: { schemas, securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    },
    null,
    2,
  ) + "\n",
);
