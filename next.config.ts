import type { NextConfig } from "next";

const config: NextConfig = {
  // Las planillas importadas viajan en el formulario: se permite hasta 4 MB (unas miles de filas).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
};

export default config;
