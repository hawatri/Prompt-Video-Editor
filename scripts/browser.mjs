// Fetch the small browser that draws previews and exports, so the first edit does not have to wait for it.
import { ensureBrowser } from "@remotion/renderer";
await ensureBrowser({ logLevel: "info" });
process.exit(0);
