import pino from "pino";
import { ecsFormat } from "@elastic/ecs-pino-format";
import { createRequire } from "module";
import { config } from "./config/index.js";

const _require = createRequire(import.meta.url);

function tryTransport(target: string, options: object) {
  try {
    _require.resolve(target);
    return { target, options };
  } catch {
    return undefined;
  }
}

function buildTransport() {
  const sink = config.LOG_SINK;
  const seqUrl = config.SEQ_URL;

  if (sink === "seq" || (seqUrl && seqUrl.length > 0)) {
    return tryTransport("pino-seq", { serverUrl: seqUrl || "http://localhost:5341" });
  }
  if (!sink) {
    return tryTransport("pino-pretty", { colorize: true, translateTime: "SYS:standard" });
  }
  return undefined;
}

const transport = buildTransport();

export const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: "noesis" },
  timestamp: pino.stdTimeFunctions.isoTime,
  ...(config.LOG_SINK === "ecs" ? ecsFormat() : {}),
  ...(transport ? { transport } : {}),
});
