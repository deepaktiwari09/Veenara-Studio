// Run with the sibling Film checkout's tsx after changes to its live protocol.
import { liveTools } from "../../Veenara-Film/src/liveTools";
import { z } from "../../Veenara-Film/node_modules/zod";
import { writeFileSync } from "node:fs";
const tools = Object.entries(liveTools)
  .filter(([name]) => !["import_scene", "export_scene"].includes(name))
  .map(([name, tool]) => ({
    name: `film.${name}`,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.schema),
  }));
writeFileSync(
  "src-tauri/src/film-tools.json",
  JSON.stringify(tools, null, 2) + "\n",
);
