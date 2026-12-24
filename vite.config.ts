import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { watch: { ignored: ["**/projects/**", "**/library/**", "**/.cache/**", "**/server/**"] } },
  optimizeDeps: { include: ["react", "react-dom/client", "remotion", "@remotion/player", "@remotion/media", "lucide-react"] },
});
