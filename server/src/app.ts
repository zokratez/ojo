import { EventEmitter } from "node:events";

import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import { z } from "zod";

import { createScanSchema } from "./schemas.js";
import type {
  AuthenticatedUser,
  Authenticator,
  CreateScanRequest,
  Problem,
  Scan,
  ScanRecord,
  ScanRepository,
  VisionService,
} from "./types.js";

export interface AppDependencies {
  auth: Authenticator;
  repository: ScanRepository;
  vision: VisionService;
}

const idSchema = z.uuid();

function problem(
  status: number,
  title: string,
  detail?: string,
  instance?: string,
): Problem {
  return {
    type: `https://api.ojo.app/problems/${status}`,
    title,
    status,
    ...(detail ? { detail } : {}),
    ...(instance ? { instance } : {}),
  };
}

function sendProblem(reply: FastifyReply, body: Problem): FastifyReply {
  return reply.code(body.status).type("application/problem+json").send(body);
}

function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/i.exec(header ?? "");
  return match?.[1] ?? null;
}

function toScan(record: ScanRecord): Scan {
  return {
    scan_id: record.id,
    status: record.status,
    ...(record.identification ? { identification: record.identification } : {}),
    measurement: null,
  };
}

export function buildApp(dependencies: AppDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  const events = new EventEmitter();

  async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<AuthenticatedUser | null> {
    const token = bearerToken(request.headers.authorization);
    if (!token) {
      sendProblem(
        reply,
        problem(
          401,
          "Unauthorized",
          "A valid bearer token is required.",
          request.url,
        ),
      );
      return null;
    }
    const user = await dependencies.auth.authenticate(token);
    if (!user) {
      sendProblem(
        reply,
        problem(
          401,
          "Unauthorized",
          "The bearer token is invalid.",
          request.url,
        ),
      );
      return null;
    }
    return user;
  }

  async function processScan(
    user: AuthenticatedUser,
    record: ScanRecord,
  ): Promise<void> {
    const startedAt = performance.now();
    try {
      const image = await dependencies.repository.loadImage(
        user,
        record.imageRef,
      );
      const result = await dependencies.vision.identify(image);
      const updated = await dependencies.repository.identify(
        user,
        record.id,
        result,
        Math.round(performance.now() - startedAt),
      );
      events.emit(record.id, toScan(updated));
    } catch (error) {
      const failure = problem(
        502,
        "Identification failed",
        error instanceof Error ? error.message : "The vision pipeline failed.",
        `/v1/scans/${record.id}`,
      );
      try {
        const updated = await dependencies.repository.fail(
          user,
          record.id,
          failure,
          Math.round(performance.now() - startedAt),
        );
        events.emit(record.id, toScan(updated));
      } catch (persistenceError) {
        app.log.error(persistenceError);
      }
    }
  }

  app.post("/v1/scans", async (request, reply) => {
    const user = await authenticate(request, reply);
    if (!user) return reply;

    const parsed = createScanSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendProblem(
        reply,
        problem(
          400,
          "Invalid request",
          z.prettifyError(parsed.error),
          request.url,
        ),
      );
    }

    const record = await dependencies.repository.create(
      user,
      parsed.data as CreateScanRequest,
    );
    void processScan(user, record);
    return reply.code(201).send({ scan_id: record.id, status: "processing" });
  });

  app.get<{ Params: { id: string } }>(
    "/v1/scans/:id",
    async (request, reply) => {
      const user = await authenticate(request, reply);
      if (!user) return reply;
      if (!idSchema.safeParse(request.params.id).success) {
        return sendProblem(
          reply,
          problem(400, "Invalid scan ID", undefined, request.url),
        );
      }

      const record = await dependencies.repository.find(
        user,
        request.params.id,
      );
      if (!record)
        return sendProblem(
          reply,
          problem(404, "Scan not found", undefined, request.url),
        );
      return reply.send(toScan(record));
    },
  );

  app.get<{ Params: { id: string } }>(
    "/v1/scans/:id/events",
    async (request, reply) => {
      const user = await authenticate(request, reply);
      if (!user) return reply;
      if (!idSchema.safeParse(request.params.id).success) {
        return sendProblem(
          reply,
          problem(400, "Invalid scan ID", undefined, request.url),
        );
      }

      const record = await dependencies.repository.find(
        user,
        request.params.id,
      );
      if (!record)
        return sendProblem(
          reply,
          problem(404, "Scan not found", undefined, request.url),
        );

      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      });

      const write = (scan: Scan): void => {
        reply.raw.write(`event: scan\ndata: ${JSON.stringify(scan)}\n\n`);
        if (
          scan.status === "identified" ||
          scan.status === "dossier_ready" ||
          scan.status === "failed"
        ) {
          events.off(record.id, write);
          reply.raw.end();
        }
      };
      request.raw.once("close", () => events.off(record.id, write));
      if (record.status === "processing") events.on(record.id, write);
      write(toScan(record));
      return reply;
    },
  );

  app.setErrorHandler((error, request, reply) => {
    request.log.error(error);
    if (reply.sent) return;
    if (
      error instanceof Error &&
      "statusCode" in error &&
      error.statusCode === 400
    ) {
      sendProblem(
        reply,
        problem(400, "Invalid request", error.message, request.url),
      );
      return;
    }
    sendProblem(
      reply,
      problem(500, "Internal Server Error", undefined, request.url),
    );
  });

  return app;
}
