import { defineTool } from "@networksinsights/tool-sdk";
import { z } from "zod";
import { MAX_CHARS } from "./logic";

export default defineTool({
  id: "chmod-calculator",
  name: "Chmod Calculator",
  category: "developer",
  summary:
    "Work out Linux file permissions: tick read, write and execute, or type 755 or rwxr-xr-x, and get the chmod command.",
  tags: ["chmod", "permissions", "linux", "unix"],
  runtime: "client",
  status: "beta",
  input: z.object({ text: z.string().max(MAX_CHARS) }),
  limits: { maxInputBytes: MAX_CHARS },
  related: ["cron-expression-explainer", "subnet-calculator", "hash-generator"],
  added: "2026-12-14",
  updated: "2026-12-14",
});
