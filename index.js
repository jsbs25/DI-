import { spawn } from "node:child_process";

const env = {
  ...process.env,
  NODE_ENV: "production",
  EARTH_ONE_SERVE_DIST: "true",
};

const child = spawn(
  process.execPath,
  ["--import", "tsx", "server.ts"],
  {
    cwd: process.cwd(),
    env,
    stdio: "inherit",
  }
);

child.on("error", (error) => {
  console.error("[EARTH ONE] 启动失败:", error);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
