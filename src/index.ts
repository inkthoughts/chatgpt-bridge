import { createServer as createHttpServer } from "node:http";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import OpenAI from "openai";
import { OpenAIImageProvider } from "./openai-image-provider.js";

function createMcpServer() {
  const server = new McpServer({
    name: "chatgpt-bridge",
    version: "1.0.0",
  });

  const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });

  const imageProvider = new OpenAIImageProvider(
    process.env.OPENAI_API_KEY ?? ""
  );

  server.registerTool(
    "ask_chatgpt",
    {
      description:
        "Send a prompt to an OpenAI GPT model and return its response.",
      inputSchema: {
        prompt: z.string().min(1).describe("The prompt to send"),
      },
    },
    async ({ prompt }) => {
      try {
        const response = await openai.responses.create({
          model: "gpt-5.6-luna",
          input: prompt,
        });

        return {
          content: [
            {
              type: "text",
              text: response.output_text,
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    "generate_image",
    {
      description:
        "Generate an image from a text prompt using OpenAI's image model.",
      inputSchema: {
        prompt: z.string().min(1).describe("The image prompt to generate"),
      },
    },
    async ({ prompt }) => {
      try {
        const imageData = await imageProvider.generate(prompt);

        return {
          content: [
            {
              type: "image",
              data: imageData,
              mimeType: "image/png",
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  server.registerTool(
    "web_research",
    {
      description:
        "Search the web for current information and return relevant sources and summaries.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("The topic or question to research"),
      },
    },
    async ({ query }) => {
      try {
        const apiKey = process.env.TAVILY_API_KEY;

        if (!apiKey) {
          throw new Error("TAVILY_API_KEY is not configured.");
        }

        const response = await fetch(
          "https://api.tavily.com/search",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              query,
              search_depth: "advanced",
              include_answer: "advanced",
              max_results: 8,
            }),
          }
        );

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(
            `Tavily request failed (${response.status}): ${errorText}`
          );
        }

        const data = await response.json();

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(data, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : String(error),
            },
          ],
          isError: true,
        };
      }
    }
  );

  return server;
}

const mcpHandler = createMcpHandler(
  () => createMcpServer(),
  {
    legacy: "stateless",
    responseMode: "json",
  }
);

async function handleRequest(req: import("node:http").IncomingMessage) {
  const protocol = "http";
  const host = req.headers.host ?? "127.0.0.1:3000";
  const url = `${protocol}://${host}${req.url ?? "/"}`;

  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }

  let body: Buffer | undefined;

  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks: Buffer[] = [];

    for await (const chunk of req) {
      chunks.push(
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      );
    }

    body = Buffer.concat(chunks);
  }

  return mcpHandler.fetch(
    new Request(url, {
      method: req.method ?? "GET",
      headers,
      body: body && body.length > 0 ? body : undefined,
      duplex: "half",
    } as RequestInit & { duplex: "half" })
  );
}

const httpServer = createHttpServer(async (req, res) => {
  const auth = req.headers.authorization;
  const expected = `Bearer ${process.env.MCP_AUTH_TOKEN}`;

  if (auth !== expected) {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Unauthorized" }));
    return;
  }

  try {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const response = await handleRequest(req);

    res.statusCode = response.status;

    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    const buffer = Buffer.from(
      await response.arrayBuffer()
    );

    res.end(buffer);
  } catch (error) {
    console.error("HTTP server error:", error);

    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
    }

    res.end(
      JSON.stringify({
        error:
          error instanceof Error ? error.message : String(error),
      })
    );
  }
});

httpServer.listen(
  Number(process.env.PORT) || 3000,
  "0.0.0.0",
  () => {
    console.error("ChatGPT Bridge MCP server running");
    console.error(
      "Local MCP endpoint: http://127.0.0.1:3000/mcp"
    );
  }
);