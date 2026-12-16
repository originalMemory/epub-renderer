import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  build: { target: ["es2020", "safari15"] },
  plugins: [viteSingleFile()],
});
