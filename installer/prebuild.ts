// Makes the page and the renderer once while the installer is built, so an installed copy starts at once and never writes into its own folder.
import { getBundle } from "../server/render.ts";
import { makeApp } from "../server/web.ts";
console.log("Page:", await makeApp());
console.log("Renderer:", await getBundle());
process.exit(0);
