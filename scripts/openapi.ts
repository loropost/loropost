import { writeFile } from "node:fs/promises";
import { operations } from "../packages/contracts/discovery";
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
              content: { "application/json": { schema: { type: "object" } } },
            },
            default: {
              description: "Operation failed",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { error: { type: "string" }, fields: {} },
                    required: ["error"],
                  },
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
      components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    },
    null,
    2,
  ) + "\n",
);
