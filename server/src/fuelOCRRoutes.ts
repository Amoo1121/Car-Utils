import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { requireAuthenticatedUser } from "./authRoutes.js";
import type { SQLiteAuthRepository } from "./authRepository.js";

const executable = fileURLToPath(new URL("../dist/fuel-ocr", import.meta.url));
const maxBytes = 10 * 1024 * 1024;

function readText(data: Buffer) {
  return new Promise<unknown>((resolve, reject) => {
    const child = execFile(executable, { timeout: 20_000, maxBuffer: 512 * 1024 }, (error, stdout) => {
      if (error) return reject(error);
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error("Invalid OCR response"));
      }
    });
    // An early decoder exit may close the pipe before Node finishes writing.
    child.stdin!.on("error", () => {
      /* execFile reports the process exit */
    });
    child.stdin!.end(data);
  });
}

export function registerFuelOCRRoutes(app: FastifyInstance, auth: SQLiteAuthRepository) {
  let active = 0;
  const available = process.platform === "darwin" && existsSync(executable);
  app.register(async (scope) => {
    scope.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: maxBytes }, (_request, body, done) =>
      done(null, body),
    );

    scope.post(
      "/api/fuel/recognize",
      {
        bodyLimit: maxBytes,
        onRequest: async (request, reply) => {
          if (!requireAuthenticatedUser(request, reply, auth)) return reply;
          if (!available) return reply.code(503).send({ message: "需要已启用截图识别的 macOS 服务，请检查安装或切换手动填写。" });
        },
      },
      async (request, reply) => {
        if (!Buffer.isBuffer(request.body) || !request.body.length) {
          return reply.code(400).send({ message: "请选择有效的图片。" });
        }
        if (active >= 2) return reply.code(429).send({ message: "本机正在处理其他图片，请稍后重试。" });
        active++;
        try {
          return { boxes: await readText(request.body) };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return reply.code(503).send({ message: "截图识别组件缺失，请重新构建 Mac 服务。" });
          }
          return reply.code(422).send({ message: "无法识别此图片，请使用清晰的 PNG、JPEG 或 HEIC 截图。" });
        } finally {
          active--;
        }
      },
    );
  });
}
