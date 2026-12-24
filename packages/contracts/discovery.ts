import { z } from "zod";
import { responseFor } from "./responses";
import { schemas, permissions, descriptions, type Operation } from "./index";
export const operations = (Object.keys(schemas) as Operation[]).map((name) => {
  const { $schema, ...schema } = z.toJSONSchema(schemas[name], {
    io: "input",
    target: "draft-2020-12",
  });
  const inputSchema = { ...schema, type: "object" as const };
  const response = responseFor(name);
  const outputSchema = response
    ? { ...z.toJSONSchema(response, { target: "draft-2020-12" }), type: "object" as const }
    : undefined;
  const scope = permissions[name];
  const write =
    "requestId" in schemas[name].shape || name === "create_access" || name === "create_webhook";
  return {
    name,
    inputSchema,
    outputSchema,
    scope,
    description: descriptions[name] || name.replaceAll("_", " "),
    annotations: {
      readOnlyHint: !write,
      destructiveHint:
        write && !["create_draft", "create_upload", "duplicate_post", "set_post_labels"].includes(name),
      idempotentHint: name !== "create_access" && name !== "create_webhook",
      openWorldHint: [
        "schedule_post",
        "publish_now",
        "bulk_schedule",
        "reschedule_post",
        "retry_failed_targets",
        "cancel_schedule",
        "create_upload",
        "complete_upload",
        "add_to_queue",
        "save_recurrence",
        "pause_recurrence",
        "save_feed",
        "list_comments",
        "reply_to_comment",
        "hide_comment",
      ].includes(name),
    },
  };
});
