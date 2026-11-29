import { handleStatus, guard } from "../_shared/core.ts";
import { makeDeps } from "../_shared/deps.ts";

Deno.serve((req: Request) => guard(() => handleStatus(req, makeDeps())));
