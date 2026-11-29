import { handleWebhook, guard } from "../_shared/core.ts";
import { makeDeps } from "../_shared/deps.ts";

Deno.serve((req: Request) => guard(() => handleWebhook(req, makeDeps())));
